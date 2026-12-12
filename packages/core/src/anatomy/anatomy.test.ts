import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PromptAnatomy } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { MODEL_TAG_EXAMPLE } from '../code/model.js';
import { createHarness } from '../testing/harness.js';

const anatomyOf = async (role: string, modelAware = true, harness = createHarness()) => harness.services.promptAnatomy.of(role, modelAware);

const ids = (anatomy: PromptAnatomy) => anatomy.parts.flatMap((part) => [part.id, ...(part.items ?? []).map((item) => item.id)]);
const partOf = (anatomy: PromptAnatomy, id: string) => anatomy.parts.find((part) => part.id === id);
const itemOf = (anatomy: PromptAnatomy, id: string) => anatomy.parts.flatMap((part) => part.items ?? []).find((item) => item.id === id);

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

describe('prompt anatomy', () => {
  it('lists the Coder\'s parts in the order it gets them, with the building rules and the tag example', async () => {
    const coder = await anatomyOf('coder');
    expect(coder.parts.map((part) => part.id)).toEqual(['approach', 'shared:working-together', 'shared:artifact-contract', 'tools', 'overview', 'model-rules', 'messages', 'orchestration-messages', 'nudges']);
    expect(partOf(coder, 'approach')).toMatchObject({ kind: 'editable', where: 'prompt', source: 'packages/core/src/roles/coder.ts → coderRole.approach' });
    expect(itemOf(coder, 'model-rules:building')).toMatchObject({ source: 'packages/core/src/code/model.ts → MODEL_BUILDING_RULES' });
    expect(itemOf(coder, 'model-rules:tag-example')?.text).toBe(MODEL_TAG_EXAMPLE);
    expect(itemOf(coder, 'model-rules:role')?.source).toBe('packages/core/src/roles/coder.ts → coderRole.modelRules');
    expect(partOf(coder, 'model-rules')?.text).toContain('@mechanic report-export');
    expect(partOf(coder, 'nudges')?.items?.map((item) => item.id)).toEqual(['nudge:uncommitted-changes', 'nudge:model-check-errors', 'nudge:artifact-file-written', 'nudge:task-not-reported']);
    expect(itemOf(coder, 'nudge:uncommitted-changes')?.text).toMatch(/^You left changes uncommitted/);
    expect(itemOf(coder, 'tool:impact')).toMatchObject({ source: 'packages/core/src/tools/impact.ts → impactTool', text: expect.stringMatching(/^Ask what a symbol/) });
  });

  it('gives the Architect reading the model, the reading rule and no building rules', async () => {
    const architect = await anatomyOf('architect');
    expect(ids(architect)).toContain('shared:reading-the-model');
    expect(ids(architect)).not.toContain('shared:reading-the-code');
    expect(ids(architect)).toContain('model-rules:reading');
    expect(ids(architect)).not.toContain('model-rules:building');
    expect(ids(architect)).not.toContain('model-rules:tag-example');
    expect(ids(architect)).toContain('overview:designs');
    expect(ids(architect)).not.toContain('nudge:uncommitted-changes');
  });

  it('gives the Orchestrator only its own model rules, its strategy and the orchestration messages', async () => {
    const orchestrator = await anatomyOf('orchestrator');
    expect(partOf(orchestrator, 'model-rules')?.items?.map((item) => item.id)).toEqual(['model-rules:role']);
    expect(orchestrator.parts.map((part) => part.id).slice(0, 3)).toEqual(['approach', 'strategy', 'shared:artifact-contract']);
    expect(ids(orchestrator)).toEqual(expect.arrayContaining(['message:drums-task-update', 'message:drums-gate', 'message:drums-briefing', 'message:drums-retro-request']));
    expect(ids(orchestrator)).not.toContain('message:drums-task');
    expect(ids(orchestrator)).not.toContain('message:drums-handover');
    expect(ids(orchestrator)).not.toContain('nudge:task-not-reported');
  });

  it('covers a custom role: the standard shared blocks and the building rules when it needs a repo', async () => {
    const harness = createHarness();
    await harness.services.customRoles.create({ name: 'Tech Writer', summary: 'Writes the docs.', approach: 'You write docs.', tools: ['post', 'impact'], needsRepo: true });
    const writer = await anatomyOf('tech-writer', true, harness);
    expect(partOf(writer, 'approach')).toMatchObject({ text: 'You write docs.', source: expect.stringContaining('roles/tech-writer/role.json') });
    expect(writer.parts.map((part) => part.id).slice(1, 4)).toEqual(['shared:reading-the-code', 'shared:working-together', 'shared:artifact-contract']);
    expect(partOf(writer, 'tools')?.items?.map((item) => item.id)).toEqual(['tool:post', 'tool:impact']);
    expect(ids(writer)).toEqual(expect.arrayContaining(['model-rules:reading', 'model-rules:building', 'model-rules:tag-example', 'nudge:uncommitted-changes']));
    expect(ids(writer)).not.toContain('model-rules:role');
  });

  it('shows the current saved approach version', async () => {
    const harness = createHarness();
    await harness.services.rolePrompts.save('reviewer', 'Review hard.');
    expect(partOf(await anatomyOf('reviewer', true, harness), 'approach')).toMatchObject({ text: 'Review hard.', source: '~/.drums/roles/reviewer/v1.md' });
  });

  it('marks the model parts as not sent for a repo without tags or design, and counts only what is sent', async () => {
    const [aware, plain] = await Promise.all([anatomyOf('coder', true), anatomyOf('coder', false)]);
    expect(partOf(aware, 'model-rules')?.sent).toBe(true);
    expect(partOf(plain, 'model-rules')).toMatchObject({ sent: false, needsModel: true });
    expect(itemOf(plain, 'model-rules:tag-example')?.sent).toBe(false);
    expect(itemOf(plain, 'overview:model')?.sent).toBe(false);
    expect(itemOf(plain, 'overview:goal')?.sent).toBe(true);
    expect(aware.approxTokens - plain.approxTokens).toBe(partOf(aware, 'model-rules')!.approxTokens);
    expect(partOf(aware, 'approach')!.approxTokens).toBe(Math.ceil(partOf(aware, 'approach')!.text!.length / 4));
  });

  it('refuses an unknown role', async () => {
    await expect(anatomyOf('nobody')).rejects.toThrow(/No role nobody/);
  });

  it('names a source file and export that exist for every part of every built-in role', async () => {
    const harness = createHarness();
    for (const role of await harness.services.rolePrompts.list()) {
      const anatomy = await anatomyOf(role.id, true, harness);
      for (const { source } of anatomy.parts.flatMap((part) => [part, ...(part.items ?? [])])) {
        const match = /^(packages\/\S+\.ts) → ([A-Za-z_]+)/.exec(source);
        if (!match) continue;
        const [, file, name] = match;
        expect(readFileSync(`${ROOT}${file}`, 'utf8'), `${source}`).toMatch(new RegExp(`export (const|function) ${name}\\b`));
      }
    }
  });
});
