import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import { viteStaticCopy } from 'vite-plugin-static-copy';

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), tailwindcss(), viteStaticCopy({targets:[{src:'node_modules/pdfjs-dist/cmaps',dest:'pdfjs'},{src:'node_modules/pdfjs-dist/standard_fonts',dest:'pdfjs'},{src:'node_modules/pdfjs-dist/wasm',dest:'pdfjs'}]})],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:3100", changeOrigin: false, ws: true } },
  },
});
