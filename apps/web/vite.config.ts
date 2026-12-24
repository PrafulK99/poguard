import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const target = process.env['API_URL'] ?? 'http://localhost:3000';

/** The browser only ever talks to this one address, so the visitor cookie works. "/api/x" becomes "/x". */
const proxy = { '/api': { target, rewrite: (path: string) => path.replace(/^\/api/, '') } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 4173, strictPort: true, proxy },
});
