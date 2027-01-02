import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  assetsInclude: ['**/*.geojson', '**/*.region', '**/*.glb', '**/*.light.bin'],
  plugins: [
    VitePWA({
      // A new version waits until the game is back in the menu: see src/updates.ts.
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Tarmak',
        short_name: 'Tarmak',
        description: 'Drive the real streets of Miami, New York, Sofia and Varna. Works offline.',
        start_url: '/',
        scope: '/',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'any',
        background_color: '#0b0c0e',
        theme_color: '#0b0c0e',
        categories: ['games'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,geojson,region,woff2,glb,mp3,wasm,bin}'],
        // Only for browsers without WebAssembly, which cannot run the game anyway.
        globIgnores: ['**/draco_decoder-*.js'],
        navigateFallback: 'index.html',
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
    }),
  ],
});
