import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';

const require = createRequire(import.meta.url);
const vadDist = dirname(require.resolve('@ricky0123/vad-web'));
// ONNX Runtime as vad-web itself resolves it.
const ortDist = dirname(createRequire(require.resolve('@ricky0123/vad-web')).resolve('onnxruntime-web/wasm'));

/** Where the browser finds voice detection's files: `voice-listener` points `@ricky0123/vad-web` here. */
const VAD_BASE = '/vad/';

/** What voice detection loads at run time: the audio worklet, the Silero v5 model, and ONNX Runtime's WASM build. */
const VAD_ASSETS: Record<string, { file: string; type: string }> = {
  'vad.worklet.bundle.min.js': { file: join(vadDist, 'vad.worklet.bundle.min.js'), type: 'text/javascript' },
  'silero_vad_v5.onnx': { file: join(vadDist, 'silero_vad_v5.onnx'), type: 'application/octet-stream' },
  'ort-wasm-simd-threaded.mjs': { file: join(ortDist, 'ort-wasm-simd-threaded.mjs'), type: 'text/javascript' },
  'ort-wasm-simd-threaded.wasm': { file: join(ortDist, 'ort-wasm-simd-threaded.wasm'), type: 'application/wasm' },
};

/** Serves voice detection's files from `node_modules` in dev and puts them in the build, so nothing comes from a CDN. */
const vadAssets = (): Plugin => ({
  name: 'drums-vad-assets',
  configureServer(server) {
    // Before Vite's own middleware, which would try to transform the `.mjs`.
    server.middlewares.use((req, res, next) => {
      const asset = req.url?.startsWith(VAD_BASE) ? VAD_ASSETS[req.url.slice(VAD_BASE.length).split('?')[0]!] : undefined;
      if (!asset) return next();
      res.setHeader('Content-Type', asset.type);
      res.end(readFileSync(asset.file));
    });
  },
  generateBundle() {
    for (const [name, asset] of Object.entries(VAD_ASSETS)) {
      this.emitFile({ type: 'asset', fileName: `${VAD_BASE.slice(1)}${name}`, source: readFileSync(asset.file) });
    }
  },
});

export default defineConfig({
  plugins: [vue(), vadAssets()],
  // `ws`: a session's terminal is a WebSocket under `/api`. `DRUMS_API` points dev at another server, e.g. the one `scripts/check-steps/voice-server.mjs` starts.
  server: { proxy: { '/api': { target: process.env.DRUMS_API ?? 'http://127.0.0.1:4180', ws: true } } },
});
