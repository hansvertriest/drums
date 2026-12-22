import { appendFile, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TranscriptFacts } from '@drums/core';
import { describe, expect, it } from 'vitest';
import { createTranscriptReader, followTranscript } from './transcript.js';

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url));
const temp = async () => realpath(await mkdtemp(join(tmpdir(), 'drums-transcript-')));

const read = (...chunks: Buffer[]) => {
  const reader = createTranscriptReader();
  for (const chunk of chunks) reader.push(chunk);
  return reader.facts();
};

const sessionFacts: TranscriptFacts = {
  // msg_1 counted once, with its last usage; the subagent call counts too.
  tokens: { inputTokens: 305, outputTokens: 55, cacheReadTokens: 3000, cacheCreationTokens: 50 },
  turns: 1,
  costUsd: 0.31,
  firstPrompt: 'Fix the flaky login test\nIt fails on CI about once a day.',
  lastActiveAt: '2026-12-22T10:00:05.000Z',
  activity: 'idle',
};

describe('transcript reader', () => {
  it('sums tokens once per model call, takes the last cost-state, the first prompt and the latest time, and skips what it does not know', async () => {
    expect(read(await fixture('session.jsonl'))).toEqual(sessionFacts);
  });

  it('reads the same in chunks split anywhere, even inside a line or a character', async () => {
    const whole = Buffer.concat([await fixture('session.jsonl'), Buffer.from('{"type":"user","message":{"content":"ünïcode ✓"},"timestamp":"2026-12-22T10:00:06.000Z"}\n')]);
    const expected = read(whole);
    for (const size of [1, 7, 64, 333]) {
      const chunks: Buffer[] = [];
      for (let at = 0; at < whole.length; at += size) chunks.push(whole.subarray(at, at + size));
      expect(read(...chunks)).toEqual(expected);
    }
    expect(expected).toMatchObject({ turns: 2, activity: 'working' });
  });

  it('holds back a last line without its newline until it is whole', () => {
    const reader = createTranscriptReader();
    reader.push(Buffer.from('{"type":"cost-state","totalCostUSD":0.5}'));
    expect(reader.facts().costUsd).toBeUndefined();
    reader.push(Buffer.from('\n'));
    expect(reader.facts().costUsd).toBe(0.5);
  });

  it('has no dollars without a cost-state, and a streaming reply means working', async () => {
    expect(read(await fixture('no-cost.jsonl'))).toEqual({
      tokens: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheCreationTokens: 0 },
      turns: 1,
      firstPrompt: 'Explain this repo',
      lastActiveAt: '2026-12-22T11:00:01.000Z',
      activity: 'working',
    });
  });

  it('skips slash commands for the title, and an interrupted turn is idle', async () => {
    expect(read(await fixture('interrupted.jsonl'))).toMatchObject({ turns: 1, firstPrompt: 'Refactor the router', activity: 'idle', lastActiveAt: '2026-12-22T12:00:03.000Z' });
  });

  it('is working while a tool runs and after its result comes back', () => {
    const reader = createTranscriptReader();
    reader.push(Buffer.from('{"type":"user","message":{"content":"go"}}\n{"type":"assistant","message":{"id":"a","stop_reason":"tool_use","content":[]}}\n'));
    expect(reader.facts().activity).toBe('working');
    reader.push(Buffer.from('{"type":"user","message":{"content":[{"type":"tool_result","content":"x"}]}}\n'));
    expect(reader.facts().activity).toBe('working');
  });

  it('has nothing but zeros for an empty transcript, and ignores garbage', () => {
    expect(read(Buffer.from('\n\n{oops\n"just a string"\n{"type":"assistant"}\n{"type":"assistant","message":{"usage":{"input_tokens":-4,"output_tokens":"9"}}}\n'))).toEqual({
      tokens: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 },
      turns: 0,
      activity: 'working',
    });
  });
});

describe('following a transcript', () => {
  const follow = (file: string) => {
    const told: TranscriptFacts[] = [];
    let present = false;
    const watch = followTranscript(async () => (present ? file : undefined), (facts) => void told.push(facts), { pollMs: 5 });
    return { told, watch, appear: () => void (present = true) };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

  it('waits for a missing file, reads it once it appears, then only what was appended', async () => {
    const file = join(await temp(), 'u.jsonl');
    const { told, watch, appear } = follow(file);
    await settle();
    expect(told).toEqual([]);

    const session = await fixture('session.jsonl');
    const cut = session.indexOf('this line') + 4; // mid-line
    await writeFile(file, session.subarray(0, cut));
    appear();
    await settle();
    expect(told.at(-1)).toMatchObject({ turns: 1, activity: 'working' });
    const count = told.length;

    await settle();
    expect(told).toHaveLength(count); // nothing new, nothing told

    await appendFile(file, session.subarray(cut));
    await watch.stop();
    expect(told.at(-1)).toEqual(sessionFacts);
  });

  it('starts over when the file is replaced by a shorter one', async () => {
    const file = join(await temp(), 'u.jsonl');
    await writeFile(file, await fixture('session.jsonl'));
    const { told, watch, appear } = follow(file);
    appear();
    await settle();
    await writeFile(file, await fixture('no-cost.jsonl'));
    await watch.stop();
    expect(told.at(-1)).toMatchObject({ turns: 1, firstPrompt: 'Explain this repo' });
    expect(told.at(-1)?.costUsd).toBeUndefined();
  });

  it('tells the same facts again when the last telling was not taken in', async () => {
    const file = join(await temp(), 'u.jsonl');
    await writeFile(file, await fixture('no-cost.jsonl'));
    let calls = 0;
    const watch = followTranscript(
      async () => file,
      async () => {
        calls += 1;
        if (calls === 1) throw new Error('store write failed');
      },
      { pollMs: 5 },
    );
    await settle();
    await watch.stop();
    expect(calls).toBe(2); // the failed one, then once more; nothing after it was taken in
  });

  it('stops looking after stop', async () => {
    const file = join(await temp(), 'u.jsonl');
    const { told, watch, appear } = follow(file);
    await watch.stop();
    appear();
    await writeFile(file, await fixture('no-cost.jsonl'));
    await settle();
    expect(told).toEqual([]);
  });
});
