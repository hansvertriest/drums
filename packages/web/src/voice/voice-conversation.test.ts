import type { AgentStatus, Post } from '@drums/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useSpeechPlayback, type PlaybackEngines } from './speech-playback';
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
  };
  const playing = ref(false);
  const audible = ref(false);
  const said: string[] = [];
  const playback = {
    playing,
    audible,
    enqueue: vi.fn((sentences: string[]) => {
      said.push(...sentences);
      playing.value = audible.value = true;
    }),
    stop: vi.fn(() => void (playing.value = audible.value = false)),
    unlock: vi.fn(),
  };
  const status = ref<Record<string, AgentStatus>>({ a1: 'idle' });
  const deps = {
    listener: (events: VoiceListenerEvents) => ((heard = events), listener),
    playback,
    send: vi.fn(async () => {}),
    running: (agent: string) => status.value[agent] === 'running',
    lastSeq: () => lastSeq,
    report: vi.fn(),
  };
  const voice = createVoiceConversation(deps);
  const setStatus = (agent: string, next: AgentStatus) => {
    status.value[agent] = next;
    voice.statusChanged(agent, next);
  };
  return { voice, deps, listener, listenerState, playback, playing, audible, said, setStatus, heard: () => heard };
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

  it('pauses the listener while a reply is read, and resumes it once the queue is said', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.voice.landed(note(6, 'A reply.'));
    await flush();
    expect(t.listener.pause).toHaveBeenCalledOnce();
    expect(t.listener.resume).not.toHaveBeenCalled();
    t.playing.value = t.audible.value = false;
    await flush();
    expect(t.listener.resume).toHaveBeenCalledOnce();
  });

  it('stops talking on request: drops the reply and its open draft, resumes listening, and leaves the turn running', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.setStatus('a1', 'running');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'A long answer. Goes' });
    await flush();
    expect(t.voice.talking.value).toBe(true);
    t.voice.stopTalking();
    await flush();
    expect(t.playback.stop).toHaveBeenCalledOnce();
    expect(t.voice.talking.value).toBe(false);
    expect(t.listener.resume).toHaveBeenCalledOnce();
    expect(t.listener.stop).not.toHaveBeenCalled();
    expect(t.voice.agent.value).toBe('a1');
    // The rest of that reply is not read, but the agent's later posts are.
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'A long answer. Goes on. ' });
    t.voice.landed(note(6, 'A long answer. Goes on. The end.'));
    expect(t.said).toEqual(['A long answer.']);
    t.voice.landed(note(7, 'Next post.'));
    expect(t.said).toEqual(['A long answer.', 'Next post.']);
  });

  it('is talking only while the reply is audible', () => {
    const t = setup();
    t.voice.start('a1');
    t.playing.value = true;
    expect(t.voice.talking.value).toBe(false);
    t.audible.value = true;
    expect(t.voice.talking.value).toBe(true);
    t.voice.stop();
    expect(t.voice.talking.value).toBe(false);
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

  it('sends speech as the next message while the agent works and nothing plays', () => {
    const t = setup();
    t.voice.start('a1');
    t.setStatus('a1', 'running');
    t.heard().utterance('Also check the tests.');
    expect(t.playback.stop).not.toHaveBeenCalled();
    expect(t.deps.send).toHaveBeenCalledWith('a1', 'Also check the tests.');
  });

  it.each([
    ['server', true],
    ['browser', false],
  ] as const)('pauses the listener while the %s voice reads, and a stop resumes it', async (engine, serverVoice) => {
    const log: string[] = [];
    const wait = (signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
    const engines: PlaybackEngines = {
      fetchAudio: async (text) => new Blob([text]),
      playAudio: async (audio, signal) => (log.push(`server:${await audio.text()}`), wait(signal)),
      say: async (text, signal) => (log.push(`browser:${text}`), wait(signal)),
      unlock: () => {},
    };
    const t = setup();
    const playback = useSpeechPlayback({ serverVoice: () => serverVoice, engines });
    const voice = createVoiceConversation({ ...t.deps, playback });
    voice.start('a1');
    await flush();
    voice.landed(note(6, 'Only sentence.'));
    await flush();
    expect(log).toEqual([`${engine}:Only sentence.`]);
    expect(t.listener.pause).toHaveBeenCalledOnce();
    expect(voice.talking.value).toBe(true);
    voice.stopTalking();
    await flush();
    expect(playback.playing.value).toBe(false);
    expect(voice.talking.value).toBe(false);
    expect(t.listener.resume).toHaveBeenCalledOnce();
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
