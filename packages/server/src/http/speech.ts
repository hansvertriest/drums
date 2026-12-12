/** Dictation, as the speech routes see it. `adapters/whisper` implements it on a whisper.cpp server. */
export interface Speech {
  /** Whether the server answers. Probed at most once in a while, so page loads don't hammer it. */
  available(): Promise<boolean>;
  /** The text heard in `audio`; throws a `SpeechError` when the server fails. */
  transcribe(audio: Uint8Array, type: string, extension: string): Promise<string>;
}

/** The speech server failed or answered nonsense: the routes turn it into a 502. */
export class SpeechError extends Error {}
