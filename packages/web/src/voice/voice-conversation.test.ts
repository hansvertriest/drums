import type { AgentStatus, Post } from '@drums/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { createVoiceConversation } from './voice-conversation';
import type { ListenerState, VoiceListenerEvents } from './voice-listener';

const at = '2026-01-01T10:00:00.000Z';
const note = (seq: number, message: string, agent = 'a1'): Post => ({ kind: 'note', seq, agent, at, title: 'Reply', message });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ lastSeq = 5 } = {}) {
  let heard!: VoiceListenerEvents;
  const listenerState = ref<ListenerState>('off');
  const listener = {
    state: listenerState,
    start: vi.fn(async () => void (listenerState.value = 'listening')),
    stop: vi.fn(() => void (listenerState.value = 'off')),
    pause: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    setPlayback: vi.fn(),
  };
  const playing = ref(false);
  const browserVoice = ref(false);
  const said: string[] = [];
  const playback = {
    playing,
    browserVoice,
    enqueue: vi.fn((sentences: string[]) => {
      said.push(...sentences);
      playing.value = true;
    }),
    stop: vi.fn(() => {
      playing.value = false;
      browserVoice.value = false;
    }),
    unlock: vi.fn(),
    onDrained: vi.fn(),
  };
  const status = ref<Record<string, AgentStatus>>({ a1: 'idle' });
  const deps = {
    listener: (events: VoiceListenerEvents) => ((heard = events), listener),
    playback,
    send: vi.fn(async () => {}),
    stopTurn: vi.fn(async () => {}),
    running: (agent: string) => status.value[agent] === 'running',
    lastSeq: () => lastSeq,
    report: vi.fn(),
  };
  const voice = createVoiceConversation(deps);
  const setStatus = (agent: string, next: AgentStatus) => {
    status.value[agent] = next;
    voice.statusChanged(agent, next);
  };
  return { voice, deps, listener, listenerState, playback, playing, browserVoice, said, setStatus, heard: () => heard };
}

describe('voice conversation', () => {
  it('starts listening to one agent, unlocking audio within the tap', async () => {
    const { voice, listener, playback } = setup();
    expect(voice.state.value).toBe('off');
    voice.start('a1');
    expect(playback.unlock).toHaveBeenCalled();
    expect(listener.start).toHaveBeenCalled();
    await flush();
    expect(voice.agent.value).toBe('a1');
    expect(voice.state.value).toBe('listening');
  });

  it('goes listening → hearing → transcribing → waiting → speaking → listening', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.listenerState.value = 'hearing';
    expect(t.voice.state.value).toBe('hearing');
    t.listenerState.value = 'transcribing';
    expect(t.voice.state.value).toBe('transcribing');
    t.listenerState.value = 'listening';
    t.heard().utterance('What did you change?');
    expect(t.deps.send).toHaveBeenCalledWith('a1', 'What did you change?');
    expect(t.voice.state.value).toBe('waiting');
    t.setStatus('a1', 'running');
    expect(t.voice.state.value).toBe('waiting');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'I changed two files. The' });
    expect(t.said).toEqual(['I changed two files.']);
    expect(t.voice.state.value).toBe('speaking');
    t.voice.landed(note(6, 'I changed two files. The tests pass.'));
    expect(t.said).toEqual(['I changed two files.', 'The tests pass.']);
    t.setStatus('a1', 'review');
    t.playing.value = false;
    expect(t.voice.state.value).toBe('listening');
  });

  it('raises the listener threshold while playback is on', async () => {
    const t = setup();
    t.voice.start('a1');
    t.playing.value = true;
    await flush();
    expect(t.listener.setPlayback).toHaveBeenLastCalledWith(true);
    t.playing.value = false;
    await flush();
    expect(t.listener.setPlayback).toHaveBeenLastCalledWith(false);
  });

  it("doesn't listen while the browser's voice speaks, and listens again after", async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.voice.landed(note(6, 'Said by the browser.'));
    t.browserVoice.value = true;
    await flush();
    expect(t.listener.pause).toHaveBeenCalledOnce();
    expect(t.listener.resume).not.toHaveBeenCalled();
    t.browserVoice.value = false;
    t.playing.value = false;
    await flush();
    expect(t.listener.resume).toHaveBeenCalledOnce();
  });

  it('stops on a tap while speaking, like a barge-in', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.setStatus('a1', 'running');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'A long answer. ' });
    t.browserVoice.value = true;
    await flush();
    t.voice.interrupt();
    expect(t.playback.stop).toHaveBeenCalled();
    expect(t.deps.stopTurn).toHaveBeenCalledWith('a1');
    await flush();
    expect(t.listener.resume).toHaveBeenCalled();
  });

  it('reads only its own agent, and nothing from before the session', () => {
    const t = setup({ lastSeq: 10 });
    t.voice.start('a1');
    t.voice.landed(note(9, 'Old news.'));
    t.voice.landed(note(11, 'Not mine.', 'a2'));
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a2', draftId: 'd9', text: 'Other agent. ' });
    expect(t.said).toEqual([]);
    t.voice.landed(note(12, 'Mine.'));
    expect(t.said).toEqual(['Mine.']);
  });

  it('on barge-in while the turn runs: stops playback, stops the agent, and reads nothing more of that turn', () => {
    const t = setup();
    t.voice.start('a1');
    t.setStatus('a1', 'running');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'A long answer. ' });
    expect(t.playing.value).toBe(true);
    t.heard().speechStart();
    expect(t.playback.stop).toHaveBeenCalled();
    expect(t.deps.stopTurn).toHaveBeenCalledWith('a1');
    t.voice.landed(note(6, 'A long answer. With more.'));
    expect(t.said).toEqual(['A long answer.']);
    // The next turn is read again.
    t.setStatus('a1', 'idle');
    t.setStatus('a1', 'running');
    t.voice.landed(note(8, 'Fresh reply.'));
    expect(t.said).toEqual(['A long answer.', 'Fresh reply.']);
  });

  it('on barge-in after the turn ended: stops playback only', () => {
    const t = setup();
    t.voice.start('a1');
    t.voice.landed(note(6, 'Done here.'));
    t.heard().speechStart();
    expect(t.playback.stop).toHaveBeenCalled();
    expect(t.deps.stopTurn).not.toHaveBeenCalled();
  });

  it('does not interrupt a working agent when nothing plays: speech is the next message', () => {
    const t = setup();
    t.voice.start('a1');
    t.setStatus('a1', 'running');
    t.heard().speechStart();
    expect(t.playback.stop).not.toHaveBeenCalled();
    expect(t.deps.stopTurn).not.toHaveBeenCalled();
    t.heard().utterance('Also check the tests.');
    expect(t.deps.send).toHaveBeenCalledWith('a1', 'Also check the tests.');
  });

  it('drops an unfinished draft when the turn ends, so the post is read whole', () => {
    const t = setup();
    t.voice.start('a1');
    t.setStatus('a1', 'running');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'Half. ' });
    t.setStatus('a1', 'idle');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'Half. Then more. ' });
    expect(t.said).toEqual(['Half.']);
  });

  it('when muted, reads nothing and stops what plays', () => {
    const t = setup();
    t.voice.start('a1');
    t.voice.landed(note(6, 'First.'));
    t.voice.toggleMute();
    expect(t.playback.stop).toHaveBeenCalled();
    t.voice.landed(note(7, 'Second.'));
    expect(t.said).toEqual(['First.']);
  });

  it('stops listening and speaking when ended', () => {
    const t = setup();
    t.voice.start('a1');
    t.voice.stop();
    expect(t.listener.stop).toHaveBeenCalled();
    expect(t.playback.stop).toHaveBeenCalled();
    expect(t.voice.state.value).toBe('off');
    t.voice.landed(note(6, 'Too late.'));
    expect(t.said).toEqual([]);
  });

  it('reports a message that could not be sent', async () => {
    const t = setup();
    t.deps.send.mockRejectedValueOnce(new Error('down'));
    t.voice.start('a1');
    t.heard().utterance('Hello');
    await flush();
    expect(t.deps.report).toHaveBeenCalled();
    expect(t.voice.state.value).toBe('listening');
  });
});
