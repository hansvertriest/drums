import type { DomainEvent } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createEventBus } from '../events/event-bus.js';
import type { Clock } from '../ports/clock.js';
import { createHarness, settle } from '../testing/harness.js';
import { createReplyStreaming, partialStringField } from './reply-streaming.js';

describe('partialStringField', () => {
  it('reads the field as far as it has arrived', () => {
    expect(partialStringField('', 'message')).toBeUndefined();
    expect(partialStringField('{"title": "Hi", ', 'message')).toBeUndefined();
    expect(partialStringField('{"title": "Hi", "mess', 'message')).toBeUndefined();
    expect(partialStringField('{"title": "Hi", "message"', 'message')).toBeUndefined();
    expect(partialStringField('{"title": "Hi", "message": ', 'message')).toBeUndefined();
    expect(partialStringField('{"title": "Hi", "message": "', 'message')).toBe('');
    expect(partialStringField('{"title": "Hi", "message": "Hello wor', 'message')).toBe('Hello wor');
    expect(partialStringField('{"title": "Hi", "message": "Hello world."}', 'message')).toBe('Hello world.');
  });

  it('decodes escapes, and leaves out one cut short until the rest arrives', () => {
    const json = String.raw`{"message": "a \"quote\"\nline\\ é 😀 end`;
    expect(partialStringField(json, 'message')).toBe('a "quote"\nline\\ é 😀 end');
    expect(partialStringField('{"message": "a \\', 'message')).toBe('a ');
    expect(partialStringField(String.raw`{"message": "a \u00`, 'message')).toBe('a ');
    expect(partialStringField(String.raw`{"message": "a \ud83d`, 'message')).toBe('a ');
    expect(partialStringField(String.raw`{"message": "a \ud83d\ude`, 'message')).toBe('a ');
  });

  it('finds the field only at the top level, past values of any kind, and only as a string', () => {
    const json = '{"title": "say \\"message\\": \\"no\\"", "nested": {"message": "no", "list": [1, "]"]}, "n": 12, "ok": true, "message": "yes';
    expect(partialStringField(json, 'message')).toBe('yes');
    expect(partialStringField('{"message": 12}', 'message')).toBeUndefined();
    expect(partialStringField('{"nested": {"message": "no"', 'message')).toBeUndefined();
    expect(partialStringField('["message", "no"]', 'message')).toBeUndefined();
  });
});

/** A clock a test moves by hand, with what was put off. */
function manualClock() {
  let now = 0;
  const later: Array<{ at: number; fn: () => void }> = [];
  const clock: Clock = {
    now: () => new Date(now),
    after(ms, fn) {
      const entry = { at: now + ms, fn };
      later.push(entry);
      return () => void later.splice(later.indexOf(entry), 1);
    },
  };
  return {
    clock,
    pending: () => later.length,
    advance(ms: number) {
      now += ms;
      for (const entry of later.filter((e) => e.at <= now)) {
        later.splice(later.indexOf(entry), 1);
        entry.fn();
      }
    },
  };
}

const delta = (partialJson: string, toolUseId = 'tu-1', toolName = 'post') => ({ type: 'tool-input-delta' as const, toolUseId, toolName, partialJson });

function setup() {
  const events = createEventBus();
  const seen: DomainEvent[] = [];
  events.on('post.drafting', (event) => seen.push(event));
  const time = manualClock();
  const replies = createReplyStreaming({ events, clock: time.clock });
  const texts = () => seen.map((event) => (event.type === 'post.drafting' ? event.text : ''));
  return { replies, seen, time, texts };
}

describe('reply streaming', () => {
  it('emits the post message written so far, scoped to the agent and its draft', () => {
    const { replies, seen } = setup();
    replies.toolInput('w1', 'a1', delta('{"title": "Hi", '));
    replies.toolInput('w1', 'a1', delta('{"title": "Hi", "message": "Hel'));
    expect(seen).toEqual([{ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'tu-1', text: 'Hel' }]);
  });

  it('emits nothing for other tools', () => {
    const { replies, seen } = setup();
    replies.toolInput('w1', 'a1', delta('{"title": "Hi", "message": "Hel', 'tu-1', 'artifact_create'));
    replies.toolInput('w1', 'a1', delta('{"message": "Hel', 'tu-2', 'report_back'));
    expect(seen).toEqual([]);
  });

  it('emits at most once per 100 ms, and what came in meanwhile after the wait', () => {
    const { replies, texts, time } = setup();
    replies.toolInput('w1', 'a1', delta('{"message": "One'));
    time.advance(30);
    replies.toolInput('w1', 'a1', delta('{"message": "One two'));
    time.advance(30);
    replies.toolInput('w1', 'a1', delta('{"message": "One two three'));
    expect(texts()).toEqual(['One']);
    expect(time.pending()).toBe(1);
    time.advance(40);
    expect(texts()).toEqual(['One', 'One two three']);
    // Nothing new: nothing to send.
    time.advance(500);
    expect(texts()).toEqual(['One', 'One two three']);
  });

  it('emits at once when a sentence ends, so speech can start', () => {
    const { replies, texts, time } = setup();
    replies.toolInput('w1', 'a1', delta('{"message": "Done'));
    time.advance(10);
    replies.toolInput('w1', 'a1', delta('{"message": "Done. Next'));
    time.advance(10);
    replies.toolInput('w1', 'a1', delta('{"message": "Done. Next line\\n'));
    expect(texts()).toEqual(['Done', 'Done. Next', 'Done. Next line\n']);
    expect(time.pending()).toBe(0);
  });

  it('starts a new draft with a new post call, and forgets the old one', () => {
    const { replies, seen, time } = setup();
    replies.toolInput('w1', 'a1', delta('{"message": "First'));
    time.advance(10);
    replies.toolInput('w1', 'a1', delta('{"message": "First and more'));
    replies.toolInput('w1', 'a1', delta('{"message": "Second', 'tu-2'));
    time.advance(500);
    expect(seen.map((e) => e.type === 'post.drafting' && [e.draftId, e.text])).toEqual([
      ['tu-1', 'First'],
      ['tu-2', 'Second'],
    ]);
  });

  it('keeps agents apart, and drops a draft when its turn ends', () => {
    const { replies, seen, time } = setup();
    replies.toolInput('w1', 'a1', delta('{"message": "Mine'));
    replies.toolInput('w1', 'a2', delta('{"message": "Theirs', 'tu-9'));
    time.advance(10);
    replies.toolInput('w1', 'a1', delta('{"message": "Mine too'));
    replies.ended('w1', 'a1');
    time.advance(500);
    expect(seen.map((e) => e.type === 'post.drafting' && [e.agent, e.text])).toEqual([
      ['a1', 'Mine'],
      ['a2', 'Theirs'],
    ]);
  });

  it('carries what the agent streams into its post tool onto the event bus', async () => {
    const { services, backend, seen } = createHarness();
    const { workspace } = await services.workspaces.create({ goal: 'Talk', repos: [] });
    const agent = workspace.agents[0]!;
    backend.last().emit(delta('{"title": "Hi", "message": "Hello'));
    backend.last().emit({ type: 'turn.ended', outcome: 'success' });
    await settle();
    expect(seen.filter((event) => event.type === 'post.drafting')).toEqual([
      { type: 'post.drafting', workspace: workspace.id, agent: agent.id, draftId: 'tu-1', text: 'Hello' },
    ]);
  });
});
