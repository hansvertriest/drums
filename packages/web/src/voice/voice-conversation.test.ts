import type { AgentStatus, Post } from '@drums/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useSpeechPlayback, type PlaybackEngines } from './speech-playback';
import { createVoiceConversation } from './voice-conversation';
import type { Capture, ListenerState, VoiceListenerEvents } from './voice-listener';
import type { VoiceMode } from './voice-mode-preference';

const at = '2026-01-01T10:00:00.000Z';
const note = (seq: number, message: string, agent = 'a1'): Post => ({ kind: 'note', seq, agent, at, title: 'Reply', message });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ lastSeq = 5, mode = 'hands-free' as VoiceMode } = {}) {
  let heard!: VoiceListenerEvents;
  const listenerState = ref<ListenerState>('off');
  const listener = {
    state: listenerState,
    start: vi.fn<(capture: Capture) => Promise<void>>(async () => void (listenerState.value = 'listening')),
    stop: vi.fn(() => void (listenerState.value = 'off')),
    setCapture: vi.fn<(capture: Capture) => Promise<void>>(async () => {}),
    pause: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    begin: vi.fn(() => void (listenerState.value = 'hearing')),
    end: vi.fn(() => void (listenerState.value = 'transcribing')),
  };
  let stored: VoiceMode = mode;
  const preference = { read: vi.fn(() => stored), write: vi.fn((next: VoiceMode) => void (stored = next)) };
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
    preference,
  };
  const voice = createVoiceConversation(deps);
  const setStatus = (agent: string, next: AgentStatus) => {
    status.value[agent] = next;
    voice.statusChanged(agent, next);
  };
  return { voice, deps, listener, listenerState, playback, playing, audible, said, setStatus, preference, heard: () => heard };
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

const draft = (text: string, draftId = 'd1') => ({ type: 'post.drafting' as const, workspace: 'w1', agent: 'a1', draftId, text });

describe('push to talk', () => {
  it('starts in the preferred mode, with the mic open but not recording', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    expect(t.listener.start).toHaveBeenCalledWith('held');
    await flush();
    expect(t.voice.mode.value).toBe('push-to-talk');
    expect(t.voice.state.value).toBe('ready');
  });

  it('goes ready → hearing while held → transcribing → waiting → speaking → ready', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.press();
    expect(t.listener.begin).toHaveBeenCalledOnce();
    expect(t.voice.held.value).toBe(true);
    expect(t.voice.state.value).toBe('hearing');
    t.voice.release();
    expect(t.listener.end).toHaveBeenCalledOnce();
    expect(t.voice.state.value).toBe('transcribing');
    t.listenerState.value = 'listening';
    t.heard().utterance('Run the tests.');
    expect(t.voice.state.value).toBe('waiting');
    t.setStatus('a1', 'running');
    t.voice.drafting(draft('They pass. '));
    expect(t.voice.state.value).toBe('speaking');
    // The listener is never paused: it records only while held.
    await flush();
    expect(t.listener.pause).not.toHaveBeenCalled();
    t.playing.value = false;
    expect(t.voice.state.value).toBe('waiting');
    t.setStatus('a1', 'idle');
    expect(t.voice.state.value).toBe('ready');
  });

  it('goes back to ready after a blip or an empty transcript', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.press();
    t.listener.end.mockImplementationOnce(() => void (t.listenerState.value = 'listening'));
    t.voice.release();
    expect(t.voice.state.value).toBe('ready');
  });

  it('stops the reading on a press, like stopTalking, and leaves the turn running', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.setStatus('a1', 'running');
    t.voice.drafting(draft('A long answer. Goes'));
    expect(t.voice.state.value).toBe('speaking');
    t.voice.press();
    expect(t.playback.stop).toHaveBeenCalledOnce();
    expect(t.voice.state.value).toBe('hearing');
    expect(t.listener.stop).not.toHaveBeenCalled();
    // The rest of that draft stays unsaid.
    t.voice.drafting(draft('A long answer. Goes on. '));
    t.voice.release();
    expect(t.said).toEqual(['A long answer.']);
  });

  it('holds back what comes while held and reads it on release', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.setStatus('a1', 'running');
    t.voice.press();
    t.voice.drafting(draft('First. ', 'd2'));
    t.voice.landed(note(6, 'Second.'));
    expect(t.said).toEqual([]);
    expect(t.playback.enqueue).not.toHaveBeenCalled();
    expect(t.voice.state.value).toBe('hearing');
    t.voice.release();
    expect(t.said).toEqual(['First.', 'Second.']);
    expect(t.voice.state.value).toBe('speaking');
  });

  it('drops what was held back when muted or ended', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.press();
    t.voice.landed(note(6, 'Unsaid.'));
    t.voice.toggleMute();
    t.voice.release();
    expect(t.said).toEqual([]);
  });

  it('ignores press and release while starting, in hands-free, and a release without a press', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.press();
    t.voice.start('a1');
    t.listenerState.value = 'starting';
    t.voice.press();
    t.voice.release();
    expect(t.listener.begin).not.toHaveBeenCalled();
    expect(t.listener.end).not.toHaveBeenCalled();
    const h = setup();
    h.voice.start('a1');
    await flush();
    h.voice.press();
    h.voice.release();
    expect(h.listener.begin).not.toHaveBeenCalled();
    expect(h.voice.held.value).toBe(false);
  });

  it('records again while the last utterance is transcribed', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.press();
    t.voice.release();
    expect(t.voice.state.value).toBe('transcribing');
    t.voice.press();
    expect(t.listener.begin).toHaveBeenCalledTimes(2);
    expect(t.voice.state.value).toBe('hearing');
  });
});

describe('switching modes', () => {
  it('switches the capture mid-session, keeping the agent and what plays, and saves the mode', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.voice.landed(note(6, 'Still reading.'));
    t.voice.setMode('push-to-talk');
    expect(t.listener.setCapture).toHaveBeenCalledWith('held');
    expect(t.preference.write).toHaveBeenCalledWith('push-to-talk');
    expect(t.voice.agent.value).toBe('a1');
    expect(t.playback.stop).not.toHaveBeenCalled();
    expect(t.voice.state.value).toBe('speaking');
    t.playing.value = false;
    await flush();
    // Push to talk doesn't resume a listener it never paused.
    expect(t.listener.resume).not.toHaveBeenCalled();
    expect(t.voice.state.value).toBe('ready');
  });

  it('switching back to hands-free while a reply plays keeps the listener paused', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.landed(note(6, 'Reading.'));
    await flush();
    t.voice.setMode('hands-free');
    expect(t.listener.pause).toHaveBeenCalledOnce();
    expect(t.listener.setCapture).toHaveBeenCalledWith('voice');
    t.playing.value = false;
    await flush();
    expect(t.listener.resume).toHaveBeenCalledOnce();
    expect(t.voice.state.value).toBe('listening');
  });

  it('releases a held talk control before switching', async () => {
    const t = setup({ mode: 'push-to-talk' });
    t.voice.start('a1');
    await flush();
    t.voice.press();
    t.voice.setMode('hands-free');
    expect(t.listener.end).toHaveBeenCalledOnce();
    expect(t.voice.held.value).toBe(false);
  });

  it('only saves the mode without a session, and the next session starts in it', async () => {
    const t = setup();
    t.voice.setMode('push-to-talk');
    expect(t.listener.setCapture).not.toHaveBeenCalled();
    t.voice.start('a1');
    expect(t.listener.start).toHaveBeenCalledWith('held');
  });
});
