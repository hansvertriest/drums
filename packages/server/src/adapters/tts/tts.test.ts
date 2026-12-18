import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SpeechError } from '../../http/speech.js';
import { createTts } from './tts.js';

interface Received {
  method: string;
  url: string;
  contentType: string;
  body: string;
}

/** A stand-in for Kokoro-FastAPI: a page on `/`, and `/v1/audio/speech` that answers with `reply`. */
let tts: Server;
let ttsUrl: string;
let received: Received[] = [];
const MP3 = Buffer.from([0xff, 0xf3, 1, 2]);
let reply: { status: number; type: string; body: Buffer | string } = { status: 200, type: 'audio/mpeg', body: MP3 };

const read = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

beforeAll(async () => {
  tts = createServer(async (request, response) => {
    received.push({ method: request.method!, url: request.url!, contentType: request.headers['content-type'] ?? '', body: await read(request) });
    if (request.url === '/v1/audio/speech') response.writeHead(reply.status, { 'content-type': reply.type }).end(reply.body);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => tts.listen(0, '127.0.0.1', resolve));
  ttsUrl = `http://127.0.0.1:${(tts.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => tts.close(() => resolve())));
afterEach(() => {
  received = [];
  reply = { status: 200, type: 'audio/mpeg', body: MP3 };
});

async function deadUrl() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

const kokoro = (options: Partial<Parameters<typeof createTts>[0]> = {}) => createTts({ url: ttsUrl, model: 'kokoro', voice: 'af_heart', ...options });

describe('the TTS adapter', () => {
  it('asks /v1/audio/speech for mp3 with the model and voice, and hands back the audio and its type', async () => {
    const spoken = await kokoro({ url: `${ttsUrl}/` }).speak('Hello, drums.');
    expect([...spoken.audio]).toEqual([...MP3]);
    expect(spoken.contentType).toBe('audio/mpeg');
    const request = received.find((r) => r.url === '/v1/audio/speech')!;
    expect(request.method).toBe('POST');
    expect(request.contentType).toBe('application/json');
    expect(JSON.parse(request.body)).toEqual({ model: 'kokoro', voice: 'af_heart', input: 'Hello, drums.', response_format: 'mp3' });
  });

  it('is available when the server answers at all, even 404, and probes only once in a while', async () => {
    let time = 0;
    const synthesis = kokoro({ now: () => time });
    expect(await synthesis.available()).toBe(true);
    expect(await synthesis.available()).toBe(true);
    expect(received.filter((r) => r.url === '/')).toHaveLength(1);
    time = 30_000;
    await synthesis.available();
    expect(received.filter((r) => r.url === '/')).toHaveLength(2);
  });

  it('is unavailable when nothing listens, and fails to speak with a SpeechError', async () => {
    const synthesis = kokoro({ url: await deadUrl() });
    expect(await synthesis.available()).toBe(false);
    await expect(synthesis.speak('Hello.')).rejects.toBeInstanceOf(SpeechError);
  });

  it('throws a SpeechError when the server fails, answers with something other than audio, or with nothing', async () => {
    reply = { status: 500, type: 'application/json', body: '{"detail":"voice not found"}' };
    await expect(kokoro().speak('Hello.')).rejects.toThrow(/answered 500: .*voice not found/);
    reply = { status: 200, type: 'application/json', body: '{"detail":"oops"}' };
    await expect(kokoro().speak('Hello.')).rejects.toThrow(/not audio/);
    reply = { status: 200, type: 'audio/mpeg', body: '' };
    await expect(kokoro().speak('Hello.')).rejects.toThrow(/no audio/);
  });

  it('gives up on speech that takes too long, and probes again next time', async () => {
    let probes = 0;
    const slow = createServer((request, response) => {
      if (request.url === '/v1/audio/speech') return; // never answers
      probes++;
      response.end('ok');
    });
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
    const synthesis = kokoro({ url: `http://127.0.0.1:${(slow.address() as AddressInfo).port}`, speakTimeoutMs: 50, now: () => 0 });
    expect(await synthesis.available()).toBe(true);
    await expect(synthesis.speak('Hello.')).rejects.toBeInstanceOf(SpeechError);
    // The clock stands still, so only a dropped cache asks the server again.
    expect(await synthesis.available()).toBe(true);
    expect(probes).toBe(2);
    slow.closeAllConnections();
    await new Promise<void>((resolve) => slow.close(() => resolve()));
  });

  it('stops synthesizing when the asker aborts, and keeps its probe', async () => {
    let probes = 0;
    let closed!: () => void;
    const gone = new Promise<void>((resolve) => (closed = resolve));
    const slow = createServer((request, response) => {
      if (request.url === '/v1/audio/speech') return void request.socket.on('close', closed); // never answers
      probes++;
      response.end('ok');
    });
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
    const synthesis = kokoro({ url: `http://127.0.0.1:${(slow.address() as AddressInfo).port}`, now: () => 0 });
    expect(await synthesis.available()).toBe(true);
    const asker = new AbortController();
    const spoken = synthesis.speak('Hello.', asker.signal);
    setTimeout(() => asker.abort(), 20);
    await expect(spoken).rejects.toBeInstanceOf(SpeechError);
    await gone; // the TTS server saw the request go away
    expect(await synthesis.available()).toBe(true);
    expect(probes).toBe(1);
    await new Promise<void>((resolve) => slow.close(() => resolve()));
  });
});
