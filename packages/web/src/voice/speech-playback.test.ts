import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserEngines, sayWatchdogMs, useSpeechPlayback, type PlaybackEngines } from './speech-playback';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Engines that record what was said how, and finish each sound when told to. */
function fakeEngines(failing: string[] = []) {
  const log: string[] = [];
  const fetched: string[] = [];
  let finish: (() => void) | undefined;
  const wait = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      finish = resolve;
      signal.addEventListener('abort', () => resolve());
    });
  const engines: PlaybackEngines = {
    fetchAudio: async (text) => {
      fetched.push(text);
      if (failing.includes(text)) throw new Error('down');
      return new Blob([text], { type: 'audio/mpeg' });
    },
    playAudio: async (audio, signal) => {
      log.push(`server:${await audio.text()}`);
      await wait(signal);
    },
    say: async (text, signal) => {
      log.push(`browser:${text}`);
      await wait(signal);
    },
    unlock: vi.fn(),
  };
  return { engines, log, fetched, end: async () => (finish?.(), flush()) };
}

describe('speech playback', () => {
  it('plays sentences in order with the server voice, fetching the next one ahead', async () => {
    const fake = fakeEngines();
    const playback = useSpeechPlayback({ serverVoice: () => true, engines: fake.engines });
    const drained = vi.fn();
    playback.onDrained(drained);
    playback.enqueue(['One.', 'Two.', 'Three.']);
    await flush();
    expect(fake.log).toEqual(['server:One.']);
    expect(fake.fetched).toEqual(['One.', 'Two.']);
    expect(playback.playing.value).toBe(true);
    await fake.end();
    await fake.end();
    await fake.end();
    expect(fake.log).toEqual(['server:One.', 'server:Two.', 'server:Three.']);
    expect(playback.playing.value).toBe(false);
    expect(drained).toHaveBeenCalledOnce();
  });

  it('uses the browser voice when the server has none', async () => {
    const fake = fakeEngines();
    const playback = useSpeechPlayback({ serverVoice: () => false, engines: fake.engines });
    playback.enqueue(['Hello.']);
    await flush();
    expect(fake.log).toEqual(['browser:Hello.']);
    expect(fake.fetched).toEqual([]);
  });

  it('falls back to the browser voice for a sentence the server failed on, and keeps trying the server', async () => {
    const fake = fakeEngines(['Bad.']);
    const playback = useSpeechPlayback({ serverVoice: () => true, engines: fake.engines });
    playback.enqueue(['Bad.', 'Good.']);
    await flush();
    await fake.end();
    expect(fake.log).toEqual(['browser:Bad.', 'server:Good.']);
  });

  it('stops at once, drops the queue, and does not report it drained', async () => {
    const fake = fakeEngines();
    const playback = useSpeechPlayback({ serverVoice: () => true, engines: fake.engines });
    const drained = vi.fn();
    playback.onDrained(drained);
    playback.enqueue(['One.', 'Two.']);
    await flush();
    playback.stop();
    await flush();
    expect(playback.playing.value).toBe(false);
    expect(fake.log).toEqual(['server:One.']);
    expect(drained).not.toHaveBeenCalled();
    // A new reply after the stop plays on its own.
    playback.enqueue(['Three.']);
    await flush();
    expect(fake.log).toEqual(['server:One.', 'server:Three.']);
  });

  it('adds to what is playing rather than starting over', async () => {
    const fake = fakeEngines();
    const playback = useSpeechPlayback({ serverVoice: () => true, engines: fake.engines });
    playback.enqueue(['One.']);
    await flush();
    playback.enqueue(['Two.', ' ']);
    expect(fake.fetched).toEqual(['One.', 'Two.']);
    await fake.end();
    expect(fake.log).toEqual(['server:One.', 'server:Two.']);
  });

  for (const [engine, serverVoice] of [
    ['server', true],
    ['browser', false],
  ] as const) {
    it(`holds the ${engine} voice, keeping its place, and resumes from the held sentence's start`, async () => {
      const fake = fakeEngines();
      const playback = useSpeechPlayback({ serverVoice: () => serverVoice, engines: fake.engines });
      const drained = vi.fn();
      playback.onDrained(drained);
      playback.enqueue(['One.', 'Two.', 'Three.']);
      await flush();
      await fake.end();
      expect(playback.hold()).toEqual(['One.', 'Two.']);
      await flush();
      expect(playback.held.value).toBe(true);
      expect(playback.playing.value).toBe(true);
      // A second hold changes nothing; what arrives while held waits.
      expect(playback.hold()).toEqual([]);
      playback.enqueue(['Four.']);
      await flush();
      expect(fake.log).toEqual([`${engine}:One.`, `${engine}:Two.`]);
      playback.resume();
      await flush();
      expect(playback.held.value).toBe(false);
      await fake.end();
      await fake.end();
      await fake.end();
      expect(fake.log).toEqual([`${engine}:One.`, `${engine}:Two.`, `${engine}:Two.`, `${engine}:Three.`, `${engine}:Four.`]);
      expect(playback.playing.value).toBe(false);
      expect(drained).toHaveBeenCalledOnce();
    });
  }

  it('drops what is held on stop', async () => {
    const fake = fakeEngines();
    const playback = useSpeechPlayback({ serverVoice: () => true, engines: fake.engines });
    playback.enqueue(['One.', 'Two.']);
    await flush();
    playback.hold();
    playback.stop();
    expect(playback.held.value).toBe(false);
    playback.resume();
    await flush();
    expect(fake.log).toEqual(['server:One.']);
    expect(playback.playing.value).toBe(false);
  });
});

describe("the browser's voice", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('gives up on an utterance whose end never comes, so the queue goes on', async () => {
    vi.useFakeTimers();
    const synth = { speak: vi.fn(), cancel: vi.fn() };
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(readonly text: string) {}
    });
    const done = vi.fn();
    const text = 'A sentence that Chrome never finishes.';
    void browserEngines().say(text, new AbortController().signal).then(done);
    expect(synth.speak).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(sayWatchdogMs(text) - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
    expect(synth.cancel).toHaveBeenCalledOnce();
  });

  it('waits longer for longer text, up to a cap', () => {
    expect(sayWatchdogMs('x'.repeat(200))).toBeGreaterThan(sayWatchdogMs('Short.'));
    expect(sayWatchdogMs('x'.repeat(4_000))).toBe(60_000);
  });
});
