import { z } from 'zod';

/** `GET /api/speech`: whether dictation can be offered, i.e. a Whisper server is configured and answers. */
export const SpeechStatus = z.object({ available: z.boolean() });
export type SpeechStatus = z.infer<typeof SpeechStatus>;

/** The audio types `POST /api/speech/transcribe` takes, as its raw body, with the file extension Whisper gets for each. */
export const SPEECH_AUDIO_EXTENSIONS: Readonly<Record<string, string>> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
};

/** The extension for a `Content-Type` such as `audio/webm;codecs=opus`, or undefined if it isn't audio we take. */
export const speechAudioExtension = (contentType: string | undefined): string | undefined =>
  SPEECH_AUDIO_EXTENSIONS[(contentType ?? '').split(';')[0]!.trim().toLowerCase()];

/** About 25 minutes of compressed speech: far more than a message needs. */
export const MAX_SPEECH_BYTES = 25 * 1024 * 1024;

/** `POST /api/speech/transcribe` answers with the text Whisper heard. */
export const TranscriptionResponse = z.object({ text: z.string() });
export type TranscriptionResponse = z.infer<typeof TranscriptionResponse>;
