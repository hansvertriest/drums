/** @mechanic speech */
import { SpeechError, type Synthesis } from '../../http/speech.js';

/** Speech through an OpenAI-compatible TTS server, such as Kokoro-FastAPI or a Piper wrapper. */
export interface TtsOptions {
  url: string;
  model: string;
  voice: string;
  /** How long one probe's answer holds. */
  cacheMs?: number;
  /** How long a probe may take before the server counts as unreachable. */
  probeTimeoutMs?: number;
  /** How long synthesizing one request may take. */
  speakTimeoutMs?: number;
  now?: () => number;
}

const DEFAULT_CACHE_MS = 30_000;
const DEFAULT_PROBE_TIMEOUT_MS = 2_000;
/** A local TTS server speaks a few sentences in a second or two; a cold model load takes longer. */
const DEFAULT_SPEAK_TIMEOUT_MS = 60_000;

export function createTts({ url, model, voice, cacheMs = DEFAULT_CACHE_MS, probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS, speakTimeoutMs = DEFAULT_SPEAK_TIMEOUT_MS, now = Date.now }: TtsOptions): Synthesis {
  const base = url.endsWith('/') ? url : `${url}/`;
  let probed: { at: number; result: Promise<boolean> } | undefined;

  /** Any HTTP answer counts: servers differ in what they serve on `/`, and a proxy may answer 404. */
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

    async speak(text, signal) {
      const timeout = AbortSignal.timeout(speakTimeoutMs);
      let response: Response;
      try {
        response = await fetch(new URL('v1/audio/speech', base), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, voice, input: text, response_format: 'mp3' }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (error) {
        // It answered a moment ago, perhaps; look again next time. Not when the asker went away.
        if (!signal?.aborted) probed = undefined;
        throw new SpeechError(`The TTS server could not be reached: ${(error as Error).message}`);
      }
      if (!response.ok) throw new SpeechError(`The TTS server answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
      const contentType = response.headers.get('content-type')?.split(';')[0]!.trim().toLowerCase() || 'audio/mpeg';
      if (!contentType.startsWith('audio/')) throw new SpeechError(`The TTS server answered with ${contentType}, not audio: ${(await response.text()).slice(0, 200)}`);
      let audio: Uint8Array;
      try {
        audio = new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        throw new SpeechError(`The TTS server's answer broke off: ${(error as Error).message}`);
      }
      if (audio.byteLength === 0) throw new SpeechError('The TTS server answered with no audio.');
      return { audio, contentType };
    },
  };
}
