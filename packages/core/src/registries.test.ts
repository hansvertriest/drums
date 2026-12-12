import { describe, expect, it } from 'vitest';
import { createArtifactKindRegistry, createRoleRegistry, createToolRegistry } from './index.js';
import { composePrompt } from './roles/compose-prompt.js';

describe('built-in registries', () => {
  it('only give roles tools and kinds that exist', () => {
    const tools = createToolRegistry();
    const kinds = createArtifactKindRegistry();
    for (const role of createRoleRegistry().list()) {
      for (const tool of role.tools) expect(tools.has(tool)).toBe(true);
      if (role.defaultArtifactKind) expect(kinds.has(role.defaultArtifactKind)).toBe(true);
    }
  });

  it('carry the artifact contract in every role prompt', () => {
    for (const role of createRoleRegistry().list()) {
      expect(composePrompt(role.approach, role.shared)).toContain('# The artifact contract');
      expect(composePrompt(role.approach, role.shared)).toContain('class="chg"');
      expect(composePrompt(role.approach, role.shared)).toContain('base_version');
    }
  });

  it('say when to use each tool', () => {
    for (const tool of createToolRegistry().list()) {
      expect(tool.description, tool.id).toMatch(/\b(Call it|Call)\b/);
    }
  });

  /** The roles that work side by side in a peer workspace, and are delegated to in an orchestrated one. */
  const peers = () => createRoleRegistry().list().filter((role) => !role.orchestrates);

  it('hold the roles, all with a shell; only the Coder needs a repo, and only it, the Architect and the Reviewer read the model', () => {
    const registry = createRoleRegistry();
    expect(registry.list().map((role) => role.id)).toEqual(['scoper', 'researcher', 'designer', 'architect', 'coder', 'reviewer', 'review-buddy', 'orchestrator']);
    const [coders, others] = [peers().filter((role) => role.needsRepo), peers().filter((role) => !role.needsRepo && !role.writesDesigns)];
    const architects = peers().filter((role) => role.writesDesigns);
    expect(architects.map((role) => role.id)).toEqual(['architect']);
    expect(architects[0]!.tools).toEqual(expect.arrayContaining(['impact', 'model_element']));
    expect(coders.map((role) => role.id)).toEqual(['coder']);
    expect(registry.list().every((role) => role.access === 'shell-and-files')).toBe(true);
    expect(coders[0]!.tools).toEqual(expect.arrayContaining(['impact']));
    expect(coders[0]!.tools).not.toContain('checkpoint');
    // Only the Review Buddy talks to the user on a delegated task; it never gets report_back itself (drums swaps it in).
    expect(peers().filter((role) => role.talksToUser).map((role) => role.id)).toEqual(['review-buddy']);
    expect(registry.get('review-buddy')).toMatchObject({ defaultTaskKind: 'review', defaultArtifactKind: 'html' });
    expect(registry.get('review-buddy').tools).not.toContain('report_back');
    const peerTools = ['post', 'artifact_list', 'artifact_read', 'artifact_create', 'artifact_update', 'request_input', 'handover', 'feed'];
    for (const role of others) {
      const own = role.id === 'reviewer' ? [...peerTools, 'model_element'] : role.id === 'review-buddy' ? [...peerTools, 'impact'] : peerTools;
      expect([...role.tools].sort()).toEqual([...own].sort());
      expect(composePrompt(role.approach, role.shared)).toContain('read and search the code');
      expect(composePrompt(role.approach, role.shared)).not.toContain('no files');
    }
  });

  it('tell every peer role how to work beside the others', () => {
    for (const role of peers()) {
      expect(composePrompt(role.approach, role.shared), role.id).toContain('<drums-focus>');
      expect(composePrompt(role.approach, role.shared), role.id).toContain('<drums-workspace>');
      expect(composePrompt(role.approach, role.shared), role.id).toContain('request_input');
      expect(role.tools, role.id).toContain('handover');
      expect(composePrompt(role.approach, role.shared), role.id).toContain('<drums-handover');
      expect(composePrompt(role.approach, role.shared), role.id).toContain(`You are the ${role.name}`);
    }
  });

  it('give the orchestrator the delegation tools and no handover, and tell it how to delegate', () => {
    const orchestrator = createRoleRegistry().list().filter((role) => role.orchestrates);
    expect(orchestrator.map((role) => role.id)).toEqual(['orchestrator']);
    const [role] = orchestrator;
    expect(role!.tools).toEqual(expect.arrayContaining(['delegate', 'task_board', 'answer_task', 'retry_task', 'cancel_task', 'decide', 'request_input']));
    expect(role!.tools).not.toContain('handover');
    expect(role!.tools).not.toContain('report_back');
    const prompt = composePrompt(role!.approach, role!.shared);
    for (const block of ['<drums-task-update', '<drums-briefing>', '<drums-workspace>', '<drums-focus>']) expect(prompt).toContain(block);
  });

  it('give every role a summary for the picker', () => {
    const summaries = createRoleRegistry().list().map((role) => role.summary);
    expect(new Set(summaries).size).toBe(summaries.length);
  });
});
