import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_SPEAK_CHARS, SpeechStatus, TranscriptionResponse } from '@drums/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWhisper } from '../../adapters/whisper/whisper.js';
import { SpeechError, type Synthesis } from '../speech.js';
import type { HttpDeps } from '../route-group.js';
import { speechRoutes } from './speech.js';

interface Received {
  method: string;
  url: string;
  contentType: string;
  body: Buffer;
}

/** A stand-in for whisper.cpp's `whisper-server`: a page on `/`, and `/inference` that hears what `reply` says. */
let whisper: Server;
let whisperUrl: string;
let received: Received[] = [];
let reply: { status: number; body: string } = { status: 200, body: JSON.stringify({ text: '  hello drums \n' }) };

const read = (request: IncomingMessage) =>
  new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });

beforeAll(async () => {
  whisper = createServer(async (request, response) => {
    received.push({ method: request.method!, url: request.url!, contentType: request.headers['content-type'] ?? '', body: await read(request) });
    if (request.url === '/inference') {
      response.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
    } else {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<title>whisper.cpp</title>');
    }
  });
  await new Promise<void>((resolve) => whisper.listen(0, '127.0.0.1', resolve));
  whisperUrl = `http://127.0.0.1:${(whisper.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => whisper.close(() => resolve())));
afterEach(() => {
  received = [];
  reply = { status: 200, body: JSON.stringify({ text: '  hello drums \n' }) };
});

const appWith = (speech: HttpDeps['speech'], synthesis?: Synthesis) => speechRoutes.create({ speech, synthesis } as HttpDeps);
/** A port nothing listens on: bound, then closed. */
async function deadUrl() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

const transcribe = (app: ReturnType<typeof appWith>, body: BodyInit, type = 'audio/mp4') =>
  app.request('/transcribe', { method: 'POST', headers: { 'content-type': type }, body });

describe('speech routes', () => {
  it('is unavailable, and refuses to transcribe with 503, when no Whisper server is configured', async () => {
    const app = appWith(undefined);
    expect(SpeechStatus.parse(await (await app.request('/')).json())).toEqual({ transcribe: false, speak: false });
    expect((await transcribe(app, 'audio')).status).toBe(503);
  });

  it('is available when the Whisper server answers, and asks it only once in a while', async () => {
    let time = 0;
    const app = appWith(createWhisper({ url: whisperUrl, now: () => time }));
    expect(SpeechStatus.parse(await (await app.request('/')).json())).toEqual({ transcribe: true, speak: false });
    await app.request('/');
    expect(received.filter((r) => r.url === '/')).toHaveLength(1);
    time = 30_000;
    await app.request('/');
    expect(received.filter((r) => r.url === '/')).toHaveLength(2);
  });

  it('is unavailable when the Whisper server does not answer', async () => {
    const app = appWith(createWhisper({ url: await deadUrl() }));
    expect(SpeechStatus.parse(await (await app.request('/')).json())).toEqual({ transcribe: false, speak: false });
    expect((await transcribe(app, 'audio')).status).toBe(503);
  });

  it('forwards the recording to /inference as multipart and answers with the trimmed text', async () => {
    const app = appWith(createWhisper({ url: `${whisperUrl}/` }));
    const response = await transcribe(app, new Uint8Array([1, 2, 3, 4]), 'audio/webm;codecs=opus');
    expect(response.status).toBe(200);
    expect(TranscriptionResponse.parse(await response.json())).toEqual({ text: 'hello drums' });
    const inference = received.find((r) => r.url === '/inference')!;
    expect(inference.method).toBe('POST');
    expect(inference.contentType).toMatch(/^multipart\/form-data; boundary=/);
    // Parse what arrived the way whisper-server would.
    const form = await new Response(new Uint8Array(inference.body), { headers: { 'content-type': inference.contentType } }).formData();
    const file = form.get('file') as File;
    expect(file.name).toBe('speech.webm');
    expect(file.type).toBe('audio/webm');
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect(form.get('response_format')).toBe('json');
    expect(form.get('temperature')).toBe('0');
    expect(form.get('language')).toBe('auto');
    expect(form.get('suppress_nst')).toBe('true');
  });

  it('asks Whisper for the configured language', async () => {
    const app = appWith(createWhisper({ url: whisperUrl, language: 'nl' }));
    expect((await transcribe(app, new Uint8Array([1]))).status).toBe(200);
    const inference = received.find((r) => r.url === '/inference')!;
    const form = await new Response(new Uint8Array(inference.body), { headers: { 'content-type': inference.contentType } }).formData();
    expect(form.get('language')).toBe('nl');
  });

  it('answers with no text when Whisper heard only tags such as [BLANK_AUDIO]', async () => {
    const app = appWith(createWhisper({ url: whisperUrl }));
    for (const text of [' [BLANK_AUDIO]\n', '(silence)', '[Music] (wind blowing) ', '']) {
      reply = { status: 200, body: JSON.stringify({ text }) };
      expect(TranscriptionResponse.parse(await (await transcribe(app, new Uint8Array([1]))).json())).toEqual({ text: '' });
    }
    reply = { status: 200, body: JSON.stringify({ text: ' [laughs] that is it ' }) };
    expect(TranscriptionResponse.parse(await (await transcribe(app, new Uint8Array([1]))).json())).toEqual({ text: '[laughs] that is it' });
  });

  it('gives up on a transcription that takes too long, and probes again next time', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let probes = 0;
    const slow = createServer((request, response) => {
      if (request.url === '/inference') return; // never answers
      probes++;
      response.end('ok');
    });
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
    const slowUrl = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
    const whisperSpeech = createWhisper({ url: slowUrl, transcribeTimeoutMs: 50, now: () => 0 });
    const app = appWith(whisperSpeech);
    expect((await transcribe(app, new Uint8Array([1]))).status).toBe(502);
    expect(probes).toBe(1);
    // The clock stands still, so only a dropped cache asks the server again.
    expect(await whisperSpeech.available()).toBe(true);
    expect(probes).toBe(2);
    slow.closeAllConnections();
    await new Promise<void>((resolve) => slow.close(() => resolve()));
    error.mockRestore();
  });

  it('names Safari\'s recordings .m4a', async () => {
    const app = appWith(createWhisper({ url: whisperUrl }));
    expect((await transcribe(app, new Uint8Array([9]), 'audio/mp4')).status).toBe(200);
    const inference = received.find((r) => r.url === '/inference')!;
    const form = await new Response(new Uint8Array(inference.body), { headers: { 'content-type': inference.contentType } }).formData();
    expect((form.get('file') as File).name).toBe('speech.m4a');
  });

  it('answers 502 when Whisper fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = appWith(createWhisper({ url: whisperUrl }));
    reply = { status: 500, body: JSON.stringify({ error: 'failed to read audio' }) };
    expect((await transcribe(app, new Uint8Array([1]))).status).toBe(502);
    reply = { status: 200, body: JSON.stringify({ error: 'failed to read audio' }) };
    expect((await transcribe(app, new Uint8Array([1]))).status).toBe(502);
    error.mockRestore();
  });

  it('refuses what is not audio, an empty recording and one over the limit', async () => {
    const app = appWith(createWhisper({ url: whisperUrl }));
    expect((await transcribe(app, 'text', 'text/plain')).status).toBe(415);
    expect((await transcribe(app, new Uint8Array(0))).status).toBe(400);
    const tooLong = await app.request('/transcribe', { method: 'POST', headers: { 'content-type': 'audio/mp4', 'content-length': String(26 * 1024 * 1024) }, body: new Uint8Array(1) });
    expect(tooLong.status).toBe(413);
    expect(received.filter((r) => r.url === '/inference')).toHaveLength(0);
  });
});

/** A TTS server as the route sees it: up or down, speaking or failing. */
const fakeSynthesis = (up: boolean, speak: Synthesis['speak'] = async () => ({ audio: new Uint8Array([7, 8, 9]), contentType: 'audio/mpeg' })) => {
  const spoken: string[] = [];
  const synthesis: Synthesis = {
    available: async () => up,
    speak: (text, signal) => {
      spoken.push(text);
      return speak(text, signal);
    },
  };
  return { synthesis, spoken };
};

const speak = (app: ReturnType<typeof appWith>, body: unknown) =>
  app.request('/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('reading aloud', () => {
  it('reports speak on its own, next to transcribe', async () => {
    expect(SpeechStatus.parse(await (await appWith(undefined, fakeSynthesis(true).synthesis).request('/')).json())).toEqual({ transcribe: false, speak: true });
    expect(SpeechStatus.parse(await (await appWith(undefined, fakeSynthesis(false).synthesis).request('/')).json())).toEqual({ transcribe: false, speak: false });
    const both = appWith(createWhisper({ url: whisperUrl }), fakeSynthesis(true).synthesis);
    expect(SpeechStatus.parse(await (await both.request('/')).json())).toEqual({ transcribe: true, speak: true });
  });

  it('answers with the audio and its type, for the trimmed text', async () => {
    const { synthesis, spoken } = fakeSynthesis(true);
    const response = await speak(appWith(undefined, synthesis), { text: '  Hello, drums.  ' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([7, 8, 9]);
    expect(spoken).toEqual(['Hello, drums.']);
  });

  it('answers 503 when no TTS server is configured or it is down', async () => {
    expect((await speak(appWith(undefined), { text: 'Hello.' })).status).toBe(503);
    const { synthesis, spoken } = fakeSynthesis(false);
    expect((await speak(appWith(undefined, synthesis), { text: 'Hello.' })).status).toBe(503);
    expect(spoken).toEqual([]);
  });

  it('answers 502 when the TTS server fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { synthesis } = fakeSynthesis(true, async () => {
      throw new SpeechError('The TTS server answered 500: boom');
    });
    expect((await speak(appWith(undefined, synthesis), { text: 'Hello.' })).status).toBe(502);
    expect(error).toHaveBeenCalledWith('The TTS server answered 500: boom');
    error.mockRestore();
  });

  it('refuses empty text, text over the limit and what is not {text}, without asking the TTS server', async () => {
    const { synthesis, spoken } = fakeSynthesis(true);
    const app = appWith(undefined, synthesis);
    for (const body of [{ text: '' }, { text: '  \n ' }, { text: 'x'.repeat(MAX_SPEAK_CHARS + 1) }, { words: 'Hello.' }, 'not json']) {
      expect((await speak(app, body)).status).toBe(400);
    }
    expect((await speak(app, { text: 'x'.repeat(MAX_SPEAK_CHARS) })).status).toBe(200);
    expect(spoken).toHaveLength(1);
  });

  it('stops synthesis when the browser aborts its request', async () => {
    let seen: AbortSignal | undefined;
    const { synthesis } = fakeSynthesis(true, (_text, signal) => {
      seen = signal;
      return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new SpeechError('aborted'))));
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const browser = new AbortController();
    const response = appWith(undefined, synthesis).request('/speak', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Hello.' }),
      signal: browser.signal,
    });
    await vi.waitFor(() => expect(seen).toBeDefined());
    expect(seen!.aborted).toBe(false);
    browser.abort();
    expect((await response).status).toBe(502);
    expect(seen!.aborted).toBe(true);
    // Nobody is waiting for the answer: not an error worth logging.
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('refuses a body far over the text limit before reading it', async () => {
    const { synthesis, spoken } = fakeSynthesis(true);
    const response = await speak(appWith(undefined, synthesis), { text: 'x'.repeat(MAX_SPEAK_CHARS * 10) });
    expect(response.status).toBe(413);
    expect(spoken).toEqual([]);
  });
});
