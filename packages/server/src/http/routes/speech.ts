/** @mechanic speech */
import { MAX_SPEAK_CHARS, MAX_SPEECH_BYTES, SpeakRequest, speechAudioExtension, type SpeechStatus, type TranscriptionResponse } from '@drums/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { SpeechError } from '../speech.js';
import type { RouteGroup } from '../route-group.js';

const unavailable = { error: 'Dictation is not available: no Whisper server is configured or it does not answer.' };
const unspeakable = { error: 'Reading aloud is not available: no TTS server is configured or it does not answer.' };

/**
 * Dictation: the browser records, Whisper listens. Off unless `speech.whisperUrl` is configured.
 * Reading aloud: the browser sends text, the TTS server speaks it. Off unless `speech.ttsUrl` is configured.
 */
export const speechRoutes: RouteGroup = {
  path: '/api/speech',
  create({ speech, synthesis }) {
    const limit = bodyLimit({ maxSize: MAX_SPEECH_BYTES, onError: (c) => c.json({ error: 'That recording is too long.' }, 413) });
    // UTF-8 takes at most 4 bytes a character, and JSON escapes (`\uXXXX`) at most 6, plus room for the wrapping.
    const textLimit = bodyLimit({ maxSize: MAX_SPEAK_CHARS * 6 + 1024, onError: (c) => c.json({ error: 'That is too much text to read aloud.' }, 413) });
    return new Hono()
      .get('/', async (c) => {
        const [transcribe, speak] = await Promise.all([speech?.available() ?? false, synthesis?.available() ?? false]);
        return c.json({ transcribe, speak } satisfies SpeechStatus);
      })
      .post('/transcribe', limit, async (c) => {
        if (!speech || !(await speech.available())) return c.json(unavailable, 503);
        const type = c.req.header('content-type')?.split(';')[0]!.trim().toLowerCase() ?? '';
        const extension = speechAudioExtension(type);
        if (!extension) return c.json({ error: 'That is not a recording drums can send to Whisper.' }, 415);
        const audio = new Uint8Array(await c.req.arrayBuffer());
        if (audio.byteLength === 0) return c.json({ error: 'The recording is empty.' }, 400);
        try {
          return c.json({ text: await speech.transcribe(audio, type, extension) } satisfies TranscriptionResponse);
        } catch (error) {
          if (!(error instanceof SpeechError)) throw error;
          console.error(error.message);
          return c.json({ error: 'Whisper could not transcribe that.' }, 502);
        }
      })
      .post('/speak', textLimit, async (c) => {
        const body = SpeakRequest.safeParse(await c.req.json().catch(() => undefined));
        if (!body.success) return c.json({ error: 'Send the text to read aloud as {"text": "…"}, at most a few paragraphs.' }, 400);
        const text = body.data.text.trim();
        if (!text) return c.json({ error: 'There is no text to read aloud.' }, 400);
        if (!synthesis || !(await synthesis.available())) return c.json(unspeakable, 503);
        try {
          // Barge-in aborts the browser's request: synthesis stops too, so it doesn't queue ahead of the next reply.
          const { audio, contentType } = await synthesis.speak(text, c.req.raw.signal);
          return c.body(new Uint8Array(audio), 200, { 'content-type': contentType, 'cache-control': 'no-store' });
        } catch (error) {
          if (!(error instanceof SpeechError)) throw error;
          if (!c.req.raw.signal.aborted) console.error(error.message);
          return c.json({ error: 'The TTS server could not read that aloud.' }, 502);
        }
      });
  },
};
