import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { readFileSync } from 'node:fs';
import {releaseResources} from './build-resources.ts';
import assetManifest from './src/data/asset-provenance.json' with {type:'json'};
let build = { version: '0.1.0', buildId: 'development', builtAt: '', channel: 'development' };
try { build = JSON.parse(readFileSync(new URL('./build-info.json', import.meta.url), 'utf8')); } catch {}

// https://vite.dev/config/
export default defineConfig({
  define: { __ZELOS_BUILD__: JSON.stringify(build) },
  build: { rolldownOptions: { input: {
    app: fileURLToPath(new URL('./index.html', import.meta.url)),
    desktopExit: fileURLToPath(new URL('./exit-prompt.html', import.meta.url)),
  } } },
  experimental: { renderBuiltUrl(filename, { hostId, hostType }) {
    if (hostType === 'html' && hostId === 'exit-prompt.html') return './' + filename;
  } },
  plugins: [vue(), tailwindcss(), releaseResources(assetManifest), { name: 'zelos-build-info', generateBundle() { this.emitFile({ type: 'asset', fileName: 'build-info.json', source: JSON.stringify(build, null, 2) }); } }, viteStaticCopy({targets:[{src:'node_modules/pdfjs-dist/cmaps',dest:'pdfjs'},{src:'node_modules/pdfjs-dist/standard_fonts',dest:'pdfjs'},{src:'node_modules/pdfjs-dist/wasm',dest:'pdfjs'}]})],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:3100", changeOrigin: false, ws: true } },
  },
});
