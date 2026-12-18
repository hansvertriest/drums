/**
 * @mechanic speech
 * @responsibility Give the browser speech services backed by optional local servers: transcription (Whisper) and synthesis (OpenAI-compatible TTS such as Kokoro or Piper).
 * @hides The speech ports and their adapters (`adapters/whisper`, `adapters/tts`), the servers' URLs, request formats and timeouts; the browser never talks to those servers directly.
 * @interface GET /api/speech reports which services are available (transcribe, speak); POST /api/speech/transcribe audio -> text; POST /api/speech/speak text -> audio
 * @dependsOn speech-settings
 * @rejected Letting the browser call the TTS server directly: puts server URLs in the browser, hits CORS, and splits the configuration from whisperUrl's.
 */

/** Dictation, as the speech routes see it. `adapters/whisper` implements it on a whisper.cpp server. */
export interface Speech {
  /** Whether the server answers. Probed at most once in a while, so page loads don't hammer it. */
  available(): Promise<boolean>;
  /** The text heard in `audio`; throws a `SpeechError` when the server fails. */
  transcribe(audio: Uint8Array, type: string, extension: string): Promise<string>;
}

/** Spoken audio and its type, as `audio/mpeg`. */
export interface SpokenAudio {
  audio: Uint8Array;
  contentType: string;
}

/** Reading text aloud, as the speech routes see it. `adapters/tts` implements it on an OpenAI-compatible TTS server. */
export interface Synthesis {
  /** Whether the server answers. Probed at most once in a while, like `Speech.available`. */
  available(): Promise<boolean>;
  /** `text` spoken; throws a `SpeechError` when the server fails. `signal` aborts it: the asker is gone. */
  speak(text: string, signal?: AbortSignal): Promise<SpokenAudio>;
}

/** The speech server failed or answered nonsense: the routes turn it into a 502. */
export class SpeechError extends Error {}
