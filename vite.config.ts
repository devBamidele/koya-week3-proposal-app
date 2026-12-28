import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Port 3000 matches APP_URL in .env.local; /api goes to scripts/dev-api.ts locally (Vercel in production).
  server: { port: 3000, strictPort: true, proxy: { '/api': 'http://localhost:3001' } },
});
