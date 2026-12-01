import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Gym Tracker',
        short_name: 'Gym',
        display: 'standalone',
        background_color: '#0e0f12',
        theme_color: '#0e0f12',
        start_url: '.',
      },
    }),
  ],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
