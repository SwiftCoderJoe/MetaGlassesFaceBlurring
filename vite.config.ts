import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { registrationService } from './server/vitePlugin';

export default defineConfig({
  plugins: [react(), registrationService()],
  build: { rollupOptions: { input: { main: 'index.html', consent: 'consent.html' } } },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
});
