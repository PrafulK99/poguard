import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import vercel from './vercel.json' with { type: 'json' };

const target = process.env['API_URL'] ?? 'http://localhost:3000';

/** The browser only ever talks to this one address, so the visitor cookie works. "/api/x" becomes "/x". */
const proxy = { '/api': { target, rewrite: (path: string) => path.replace(/^\/api/, '') } };

/** The live site's own security headers, so the browser tests find anything they block. */
const headers = Object.fromEntries(vercel.headers.flatMap((rule) => rule.headers.map(({ key, value }) => [key, value])));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 4173, strictPort: true, proxy, headers },
});
