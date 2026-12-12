import { describe, expect, it } from 'vitest';
import { InvalidError, NotFoundError } from '../errors.js';
import { createHarness, settle } from '../testing/harness.js';
import { composePrompt } from './compose-prompt.js';
import { scoperRole } from './scoper.js';

const setup = () => {
  const harness = createHarness();
  return { ...harness, prompts: harness.services.rolePrompts };
};

describe('role prompts', () => {
  it('lists every role at its built-in version, with the shared blocks apart', async () => {
    const { prompts } = setup();
    const list = await prompts.list();
    expect(list.map((role) => [role.id, role.version])).toEqual([
      ['scoper', 0],
      ['researcher', 0],
      ['designer', 0],
      ['architect', 0],
      ['coder', 0],
      ['reviewer', 0],
      ['review-buddy', 0],
      ['orchestrator', 0],
    ]);
    expect(list[0]!.approach).toBe(scoperRole.approach);
    expect(list[0]!.shared).toContain('# The artifact contract');
    expect(list[0]!.approach).not.toContain('# The artifact contract');
  });

  it('saves a new version, makes it current, and keeps it after a reset', async () => {
    const { prompts } = setup();
    expect(await prompts.save('scoper', '  You are the Scoper, briefly.  ')).toMatchObject({ version: 1, approach: 'You are the Scoper, briefly.' });
    expect((await prompts.save('scoper', 'Second')).version).toBe(2);
    const reset = await prompts.reset('scoper');
    expect(reset).toMatchObject({ version: 0, approach: scoperRole.approach });
    expect((await prompts.history('scoper')).map((entry) => entry.version)).toEqual([1, 2]);
    expect(await prompts.version('scoper', 1)).toEqual({ version: 1, approach: 'You are the Scoper, briefly.' });
    expect(await prompts.version('scoper', 0)).toEqual({ version: 0, approach: scoperRole.approach });
  });

  it('refuses an empty or overlong approach, and roles or versions that do not exist', async () => {
    const { prompts } = setup();
    await expect(prompts.save('scoper', '   ')).rejects.toThrow(InvalidError);
    await expect(prompts.save('scoper', 'x'.repeat(20_001))).rejects.toThrow(InvalidError);
    await expect(prompts.save('nobody', 'x')).rejects.toThrow(NotFoundError);
    await expect(prompts.version('scoper', 4)).rejects.toThrow(NotFoundError);
  });

  it('resolves the whole prompt of a version, falling back to the built-in one when it is gone', async () => {
    const { prompts, rolePrompts } = setup();
    await prompts.save('scoper', 'Custom');
    expect(await prompts.resolve('scoper', 1)).toEqual({ prompt: composePrompt('Custom', scoperRole.shared), approach: 'Custom', missing: false });
    rolePrompts.forget('scoper', 1);
    expect(await prompts.resolve('scoper', 1)).toEqual({ prompt: composePrompt(scoperRole.approach, scoperRole.shared), approach: scoperRole.approach, missing: true });
  });
});

describe('agents and prompt versions', () => {
  const start = async () => {
    const harness = setup();
    const { workspace } = await harness.services.workspaces.create({ goal: 'Scope checkout' });
    return { ...harness, ws: workspace.id, first: workspace.agents[0]! };
  };

  it('starts new agents on the current version, and leaves running ones alone', async () => {
    const { prompts, services, ws, first, backend, picker } = await start();
    expect(first.promptVersion).toBe(0);
    const firstSession = backend.last();
    await prompts.save('scoper', 'You are the Scoper, the custom one.');
    picker.answer = async () => [{ role: 'scoper', instruction: 'More scoping' }];
    const second = await services.agents.add(ws, 'More scoping');
    expect(second.promptVersion).toBe(1);
    expect(backend.last().options.prompt).toBe(composePrompt('You are the Scoper, the custom one.', scoperRole.shared));
    expect(firstSession.options.prompt).toBe(composePrompt(scoperRole.approach, scoperRole.shared));
  });

  it('resumes an agent on the version it started with', async () => {
    const { prompts, services, ws, first, backend } = await start();
    const session = backend.last();
    session.emit({ type: 'session', sessionId: 's-1' });
    session.emit({ type: 'turn.ended', outcome: 'success' });
    session.end();
    await settle();
    await prompts.save('scoper', 'Custom');
    await services.agents.send(ws, first.id, 'again');
    expect(backend.last().resumedFrom).toBe('s-1');
    expect(backend.last().options.prompt).toBe(composePrompt(scoperRole.approach, scoperRole.shared));
  });

  it('runs on the built-in approach, and says so, when its saved version is gone', async () => {
    const { prompts, services, ws, backend, picker, rolePrompts } = await start();
    await prompts.save('scoper', 'Custom');
    rolePrompts.forget('scoper', 1);
    picker.answer = async () => [{ role: 'scoper', instruction: 'More' }];
    await services.agents.add(ws, 'More');
    expect(backend.last().options.prompt).toBe(composePrompt(scoperRole.approach, scoperRole.shared));
    expect((await services.workspaces.state(ws)).steps.at(-1)).toMatchObject({ kind: 'error', text: expect.stringContaining('Version 1 of the Scoper approach is gone') });
  });

  it('records the version on every turn', async () => {
    const { prompts, services, ws, backend, picker, store } = await start();
    await prompts.save('scoper', 'Custom');
    picker.answer = async () => [{ role: 'scoper', instruction: 'More' }];
    const second = await services.agents.add(ws, 'More');
    backend.last().emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(await store.listTurns(ws)).toEqual([expect.objectContaining({ agent: second.id, promptVersion: 1 })]);
  });
});
