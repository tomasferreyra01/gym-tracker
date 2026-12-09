import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Served from the site root by default; GitHub Pages project sites need VITE_BASE=/<repo>/.
const rawBase = process.env.VITE_BASE || '/';
const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

/**
 * Content Security Policy for the built app, as a <meta> tag (GitHub Pages cannot send headers).
 * - Scripts: only the app's own files. The build has no inline script (the service worker is
 *   registered from the app bundle), so an injected <script> or event handler cannot run.
 * - Network: only this origin, the Apps Script endpoint and, when the build has one, its Supabase
 *   project. Apps Script answers through a redirect to script.googleusercontent.com and redirects
 *   are checked too, so both hosts are listed. Supabase is plain HTTPS (no Realtime): no `wss:`.
 * - Styles allow inline attributes: React `style` props and some iOS layout workarounds need them.
 * Build only: the dev server relies on inline scripts and a WebSocket for hot reload.
 * `frame-ancestors` and `sandbox` are ignored in <meta> policies, so they are not listed.
 */
const contentSecurityPolicy = (supabaseOrigin?: string) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    ['connect-src', "'self'", 'https://script.google.com', 'https://script.googleusercontent.com', supabaseOrigin].filter(Boolean).join(' '),
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');

/** Origin of VITE_SUPABASE_URL, or undefined when it is missing or not an https URL (the CSP then stays as is). */
function supabaseOriginOf(url: string | undefined): string | undefined {
  try {
    const parsed = new URL(url ?? '');
    return parsed.protocol === 'https:' ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

function cspPlugin(supabaseOrigin?: string): Plugin {
  return {
    name: 'gym-tracker:csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(supabaseOrigin) }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig(({ mode }) => ({
  base,
  plugins: [
    react(),
    cspPlugin(supabaseOriginOf(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL)),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png', 'favicon.png'],
      manifest: {
        name: 'Liftrack',
        short_name: 'Liftrack',
        description: 'Registrá tus series rápido en el gimnasio y seguí tu progreso.',
        display: 'standalone',
        orientation: 'portrait',
        // No theme_color: a manifest holds a single value, which would be wrong in one of the two
        // colour schemes. index.html declares one <meta name="theme-color"> per scheme instead.
        background_color: '#000000',
        start_url: base,
        scope: base,
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  // One script file: the app is small, and a page left open across a deploy can then never ask
  // for a chunk that the new version no longer has.
  build: { rolldownOptions: { output: { codeSplitting: false } } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}));
