import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The sender address isn't secret. On Resend's shared resend.dev address the service is in test mode,
  // so the page can warn before a send instead of after. Set at build time: a new EMAIL_FROM needs a redeploy.
  define: { __EMAIL_TEST_MODE__: JSON.stringify(/@resend\.dev>?\s*$/i.test(process.env.EMAIL_FROM || 'onboarding@resend.dev')) },
  // Port 3000 matches APP_URL in .env.local; /api goes to scripts/dev-api.ts locally (Vercel in production).
  server: { port: 3000, strictPort: true, proxy: { '/api': 'http://localhost:3001' } },
});
