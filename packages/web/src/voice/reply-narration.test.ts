import type { Post } from '@drums/protocol';
import { describe, expect, it } from 'vitest';
import { createReplyNarration, segments, speakable } from './reply-narration';

const at = '2026-01-01T10:00:00.000Z';
const note = (agent: string, message: string, seq = 1): Post => ({ kind: 'note', seq, agent, at, title: 'Done', message });

describe('speakable', () => {
  it('drops markdown markers and keeps the words', () => {
    expect(speakable('## The **plan**')).toBe('The plan');
    expect(speakable('- run `npm test` in [the repo](https://x.y/z)')).toBe('run npm test in the repo');
    expect(speakable('> 1. _first_ ~~gone~~ step')).toBe('first gone step');
    expect(speakable('see https://example.com/a?b for *more*')).toBe('see for more');
  });

  it('keeps underscores inside identifiers and code as they are', () => {
    expect(speakable('set snake_case_name and `a_b*c`')).toBe('set snake_case_name and a_b*c');
  });

  it('reads a table row as its cells and skips separators and rules', () => {
    expect(speakable('| id | holds |')).toBe('id, holds');
    expect(speakable('|---|:--|')).toBe('');
    expect(speakable('---')).toBe('');
    expect(speakable('![diagram](data:x)')).toBe('');
  });
});

describe('segments', () => {
  it('releases only sentences closed by whitespace while the text grows', () => {
    expect(segments('Hello there. How are', false).map((s) => s.speech)).toEqual(['Hello there.']);
    expect(segments('Hello there.', false)).toEqual([]);
    expect(segments('Hello there.', true).map((s) => s.speech)).toEqual(['Hello there.']);
  });

  it('ends a piece at a line break, and does not cut a numbered list item at its number', () => {
    expect(segments('Steps\n1. Build it. Then\n', false).map((s) => s.speech)).toEqual(['Steps', 'Build it.', 'Then']);
  });

  it('skips code blocks, and waits for an unfinished fence line', () => {
    const text = 'Look:\n```ts\nconst a = 1. b\n```\nDone.\n';
    expect(segments(text, false).map((s) => s.speech).filter(Boolean)).toEqual(['Look:', 'Done.']);
    expect(segments('Look:\n``', false).map((s) => s.speech)).toEqual(['Look:']);
  });

  it('keeps the end of a piece as text is added', () => {
    const early = segments('One. Two', false);
    const later = segments('One. Two. Three.\n', false);
    expect(later[0]!.end).toBe(early[0]!.end);
  });
});

describe('reply narration', () => {
  it('speaks each sentence once as the draft grows, then only the rest when the post lands', () => {
    const narration = createReplyNarration();
    expect(narration.draft('a1', 'd1', 'First sentence. Sec')).toEqual(['First sentence.']);
    expect(narration.draft('a1', 'd1', 'First sentence. Second one')).toEqual([]);
    expect(narration.draft('a1', 'd1', 'First sentence. Second one! Third')).toEqual(['Second one!']);
    expect(narration.landed(note('a1', 'First sentence. Second one! Third and last.'))).toEqual(['Third and last.']);
  });

  it('speaks the whole post when it was never drafted', () => {
    const narration = createReplyNarration();
    expect(narration.landed(note('a1', 'All of it. **Really**.'))).toEqual(['All of it.', 'Really.']);
  });

  it('matches a post to the draft of its own agent', () => {
    const narration = createReplyNarration();
    narration.draft('a1', 'd1', 'From one. ');
    narration.draft('a2', 'd2', 'From two. ');
    expect(narration.landed(note('a2', 'From two. More.'))).toEqual(['More.']);
    expect(narration.landed(note('a1', 'From one. Rest.'))).toEqual(['Rest.']);
  });

  it('ignores a draft event that comes after its post landed', () => {
    const narration = createReplyNarration();
    narration.draft('a1', 'd1', 'Hi. ');
    narration.landed(note('a1', 'Hi. Bye.'));
    expect(narration.draft('a1', 'd1', 'Hi. Bye. ')).toEqual([]);
  });

  it('drops the open drafts of an agent whose turn ended', () => {
    const narration = createReplyNarration();
    narration.draft('a1', 'd1', 'Started. ');
    narration.abandon('a1');
    expect(narration.draft('a1', 'd1', 'Started. Again. ')).toEqual([]);
    // A post that lands later was not this draft: all of it is said.
    expect(narration.landed(note('a1', 'Fresh.'))).toEqual(['Fresh.']);
  });

  it('says nothing more of a hushed draft, nor of the post it lands as, and reads the posts after it', () => {
    const narration = createReplyNarration();
    expect(narration.draft('a1', 'd1', 'Long reply. Goes on')).toEqual(['Long reply.']);
    narration.hush('a1');
    expect(narration.draft('a1', 'd1', 'Long reply. Goes on and on. ')).toEqual([]);
    expect(narration.landed(note('a1', 'Long reply. Goes on and on. The end.'))).toEqual([]);
    expect(narration.draft('a1', 'd2', 'Next one. ')).toEqual(['Next one.']);
    expect(narration.landed(note('a1', 'Another post.', 2))).toEqual(['Another post.']);
  });

  it('speaks only the one-line note of an artifact version, and nothing of other posts', () => {
    const narration = createReplyNarration();
    const version: Post = { kind: 'version', seq: 2, agent: 'a1', at, title: 'Plan', message: 'First draft of the plan', artifact: 'x1', version: 1 };
    expect(narration.landed(version)).toEqual(['First draft of the plan']);
    expect(narration.landed({ kind: 'message', seq: 3, agent: 'a1', at, text: 'Hello.' })).toEqual([]);
    expect(narration.landed({ kind: 'decision', seq: 4, agent: 'a1', at, decision: 'Go.', reason: 'Yes.' })).toEqual([]);
  });

  it('matches a post to the draft whose text begins it, past a stale one', () => {
    const narration = createReplyNarration();
    // A post call that failed validation: it never lands.
    expect(narration.draft('a1', 'stale', 'Broken attempt. ')).toEqual(['Broken attempt.']);
    narration.draft('a1', 'd2', 'The real   one. Its');
    expect(narration.landed(note('a1', 'The real one. Its end.'))).toEqual(['The real one.', 'Its end.']);
    // The stale draft stays open until the turn ends, and doesn't take the next post either.
    expect(narration.landed(note('a1', 'Something else.'))).toEqual(['Something else.']);
    narration.abandon('a1');
    expect(narration.draft('a1', 'stale', 'Broken attempt. More. ')).toEqual([]);
  });

  it('reads two posts of one message in order', () => {
    const narration = createReplyNarration();
    expect(narration.draft('a1', 'd1', 'First post. Its tail')).toEqual(['First post.']);
    // The second post streams before the first lands: it waits.
    expect(narration.draft('a1', 'd2', 'Second post. Also')).toEqual([]);
    expect(narration.landed(note('a1', 'First post. Its tail.'))).toEqual(['Its tail.', 'Second post.']);
    expect(narration.draft('a1', 'd2', 'Second post. Also more. ')).toEqual(['Also more.']);
    expect(narration.landed(note('a1', 'Second post. Also more. Done.'))).toEqual(['Done.']);
  });
});

