import type { AgentStatus, Post } from '@drums/protocol';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useSpeechPlayback, type PlaybackEngines } from './speech-playback';
import { createVoiceConversation, HOLD_HEARING_MS, isEcho } from './voice-conversation';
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
    setPlayback: vi.fn(),
  };
  const playing = ref(false);
  const held = ref(false);
  const said: string[] = [];
  const playback = {
    playing,
    held,
    hold: vi.fn(() => {
      if (!playing.value || held.value) return [];
      held.value = true;
      return said.slice(-2);
    }),
    resume: vi.fn(() => void (held.value = false)),
    enqueue: vi.fn((sentences: string[]) => {
      said.push(...sentences);
      playing.value = true;
    }),
    stop: vi.fn(() => {
      playing.value = false;
      held.value = false;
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
  return { voice, deps, listener, listenerState, playback, playing, held, said, setStatus, heard: () => heard };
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

  it('stops on a tap while speaking, like a barge-in', async () => {
    const t = setup();
    t.voice.start('a1');
    await flush();
    t.setStatus('a1', 'running');
    t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'A long answer. ' });
    t.voice.interrupt();
    expect(t.playback.stop).toHaveBeenCalled();
    expect(t.deps.stopTurn).toHaveBeenCalledWith('a1');
    expect(t.listener.stop).not.toHaveBeenCalled();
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
    t.heard().utterance('Wait, do something else.');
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
    t.heard().utterance('Thanks, now the tests.');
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

  describe('speech over the reply: hold, then check', () => {
    /** A session reading a running turn's reply, with the user's speech just starting over it. */
    async function held() {
      const t = setup();
      t.voice.start('a1');
      await flush();
      t.setStatus('a1', 'running');
      t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'First I read the code. Then I ran the tests. ' });
      t.listenerState.value = 'hearing';
      t.heard().speechStart();
      return t;
    }

    it('holds at once, without stopping the agent, and shows hearing', async () => {
      const t = await held();
      expect(t.playback.hold).toHaveBeenCalledOnce();
      expect(t.held.value).toBe(true);
      expect(t.playback.stop).not.toHaveBeenCalled();
      expect(t.deps.stopTurn).not.toHaveBeenCalled();
      expect(t.voice.state.value).toBe('hearing');
      t.listenerState.value = 'transcribing';
      expect(t.voice.state.value).toBe('transcribing');
    });

    it('barges in on real speech: drops the reply, stops the turn, sends the words', async () => {
      const t = await held();
      t.listenerState.value = 'transcribing';
      t.heard().utterance('Stop, look at the server instead.');
      expect(t.playback.stop).toHaveBeenCalled();
      expect(t.deps.stopTurn).toHaveBeenCalledWith('a1');
      expect(t.deps.send).toHaveBeenCalledWith('a1', 'Stop, look at the server instead.');
      expect(t.playback.resume).not.toHaveBeenCalled();
      // What is left of the stopped turn isn't read.
      t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'First I read the code. Then I ran the tests. All pass. ' });
      expect(t.said).toEqual(['First I read the code.', 'Then I ran the tests.']);
    });

    it.each([
      ['a misfire', (t: Awaited<ReturnType<typeof held>>) => t.heard().dropped()],
      ['an utterance too short to send', (t: Awaited<ReturnType<typeof held>>) => t.heard().dropped()],
    ])('resumes from the held sentence after %s', async (_, drop) => {
      const t = await held();
      // A draft that arrives while held is queued as usual.
      t.voice.drafting({ type: 'post.drafting', workspace: 'w1', agent: 'a1', draftId: 'd1', text: 'First I read the code. Then I ran the tests. All pass. ' });
      expect(t.said.at(-1)).toBe('All pass.');
      drop(t);
      expect(t.playback.resume).toHaveBeenCalledOnce();
      expect(t.held.value).toBe(false);
      expect(t.playback.stop).not.toHaveBeenCalled();
      expect(t.deps.stopTurn).not.toHaveBeenCalled();
      expect(t.deps.send).not.toHaveBeenCalled();
    });

    it('resumes on an echo of what was being read, and sends nothing', async () => {
      const t = await held();
      t.heard().utterance('then I ran the test');
      expect(t.playback.resume).toHaveBeenCalledOnce();
      expect(t.playback.stop).not.toHaveBeenCalled();
      expect(t.deps.stopTurn).not.toHaveBeenCalled();
      expect(t.deps.send).not.toHaveBeenCalled();
    });

    it('resumes when no verdict comes in time, and still barges in on real speech that ends later', async () => {
      vi.useFakeTimers();
      try {
        const holding = held();
        await vi.advanceTimersByTimeAsync(0);
        const t = await holding;
        vi.advanceTimersByTime(HOLD_HEARING_MS - 1);
        expect(t.playback.resume).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(t.playback.resume).toHaveBeenCalledOnce();
        expect(t.deps.send).not.toHaveBeenCalled();
        t.heard().utterance('Hold on, I have a question.');
        expect(t.playback.stop).toHaveBeenCalled();
        expect(t.deps.send).toHaveBeenCalledWith('a1', 'Hold on, I have a question.');
      } finally {
        vi.useRealTimers();
      }
    });

    it('lets a tap stop a held reply', async () => {
      const t = await held();
      t.voice.interrupt();
      expect(t.playback.stop).toHaveBeenCalled();
      expect(t.deps.stopTurn).toHaveBeenCalledWith('a1');
    });
  });

  it.each([
    ['server', true],
    ['browser', false],
  ] as const)('takes the %s voice through the same hold: a misfire replays the held sentence, real speech stops it', async (engine, serverVoice) => {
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
    t.heard().speechStart();
    expect(playback.held.value).toBe(true);
    t.heard().dropped();
    await flush();
    expect(log).toEqual([`${engine}:Only sentence.`, `${engine}:Only sentence.`]);
    t.heard().speechStart();
    t.heard().utterance('Something else entirely.');
    expect(playback.playing.value).toBe(false);
    expect(t.deps.send).toHaveBeenCalledWith('a1', 'Something else entirely.');
  });

  it('tells an echo from the user', () => {
    const read = ['First I read the code.', 'Then I ran the tests — all 12 pass!'];
    expect(isEcho('Then I ran the tests, all twelve pass.', read)).toBe(true);
    expect(isEcho('...', read)).toBe(true);
    expect(isEcho('No, wait. Check the deploy first.', read)).toBe(false);
    expect(isEcho('Run the tests again please', read)).toBe(false);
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
