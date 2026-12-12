import { SpeechError, type Speech } from '../../http/speech.js';

/** Dictation through a whisper.cpp `whisper-server`. */
export interface WhisperOptions {
  url: string;
  /** What to listen for: a language code, or `auto` to detect it. */
  language?: string;
  /** How long one probe's answer holds. */
  cacheMs?: number;
  /** How long a probe may take before the server counts as unreachable. */
  probeTimeoutMs?: number;
  /** How long a transcription may take. */
  transcribeTimeoutMs?: number;
  now?: () => number;
}

const DEFAULT_CACHE_MS = 30_000;
const DEFAULT_PROBE_TIMEOUT_MS = 2_000;
/** whisper.cpp on a laptop transcribes a minute of speech in well under this. */
const DEFAULT_TRANSCRIBE_TIMEOUT_MS = 120_000;

/** Whisper's non-speech tags, as `[BLANK_AUDIO]` or `(silence)`: a transcript of only these heard nothing. */
const ONLY_TAGS = /^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))*\s*$/;

export function createWhisper({ url, language = 'auto', cacheMs = DEFAULT_CACHE_MS, probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS, transcribeTimeoutMs = DEFAULT_TRANSCRIBE_TIMEOUT_MS, now = Date.now }: WhisperOptions): Speech {
  const base = url.endsWith('/') ? url : `${url}/`;
  let probed: { at: number; result: Promise<boolean> } | undefined;

  /** Any HTTP answer counts: whisper-server serves a page on `/`, but a proxy in front of it may not. */
  const probe = async () => {
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(probeTimeoutMs) });
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  };

  return {
    available() {
      if (!probed || now() - probed.at >= cacheMs) probed = { at: now(), result: probe() };
      return probed.result;
    },

    async transcribe(audio, type, extension) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type }), `speech.${extension}`);
      form.append('response_format', 'json');
      form.append('temperature', '0');
      // whisper-server listens for English unless told otherwise.
      form.append('language', language);
      // Keep it from writing out non-speech, as `[BLANK_AUDIO]`.
      form.append('suppress_nst', 'true');
      let response: Response;
      try {
        response = await fetch(new URL('inference', base), { method: 'POST', body: form, signal: AbortSignal.timeout(transcribeTimeoutMs) });
      } catch (error) {
        // It answered a moment ago, perhaps; look again next time.
        probed = undefined;
        throw new SpeechError(`Whisper could not be reached: ${(error as Error).message}`);
      }
      const body = await response.text();
      if (!response.ok) throw new SpeechError(`Whisper answered ${response.status}: ${body.slice(0, 200)}`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new SpeechError('Whisper did not answer with JSON.');
      }
      const { text, error } = (parsed ?? {}) as { text?: unknown; error?: unknown };
      if (typeof text !== 'string') throw new SpeechError(typeof error === 'string' ? `Whisper failed: ${error}` : 'Whisper answered without text.');
      return ONLY_TAGS.test(text) ? '' : text.trim();
    },
  };
}
