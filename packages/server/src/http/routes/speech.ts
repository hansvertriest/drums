import { MAX_SPEECH_BYTES, speechAudioExtension, type SpeechStatus, type TranscriptionResponse } from '@drums/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { SpeechError } from '../speech.js';
import type { RouteGroup } from '../route-group.js';

const unavailable = { error: 'Dictation is not available: no Whisper server is configured or it does not answer.' };

/** Dictation: the browser records, Whisper listens. Off unless `speech.whisperUrl` is configured. */
export const speechRoutes: RouteGroup = {
  path: '/api/speech',
  create({ speech }) {
    const limit = bodyLimit({ maxSize: MAX_SPEECH_BYTES, onError: (c) => c.json({ error: 'That recording is too long.' }, 413) });
    return new Hono()
      .get('/', async (c) => c.json({ available: speech ? await speech.available() : false } satisfies SpeechStatus))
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
      });
  },
};
