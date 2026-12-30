import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Where the Dezent server runs while one works on the page. */
const SERVER = process.env.DEZENT_SERVER ?? 'http://localhost:7400';
/** The server takes a change only from its own address, so the page passes for it here. */
const to = { target: SERVER, changeOrigin: true, headers: { origin: SERVER } };

export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy: { '/api': { ...to, ws: true }, '/auth': to } },
  build: { outDir: 'dist/app', target: 'es2023' },
});
