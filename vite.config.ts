import { buildMetadata } from './scripts/buildMetadata.mjs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const info = buildMetadata(mode);
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [
      {
        name: 'spotheon-version',
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(info) });
        },
      },
      react(), 
      tailwindcss(),
      VitePWA({
        injectRegister: false,
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'icon-512.svg'],
        manifest: {
          name: 'Spotheon',
          short_name: 'Spotheon',
          description: 'The ultimate location-based AR experience',
          theme_color: '#3B82F6',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          categories: ['navigation', 'social', 'travel'],
          launch_handler: {
            client_mode: ['navigate-existing', 'auto']
          },
          icons: [
            {
              src: 'icon-512.svg',
              sizes: '512x512',
              type: 'image/svg+xml',
              purpose: 'any'
            },
            {
              src: 'icon-512.svg',
              sizes: '512x512',
              type: 'image/svg+xml',
              purpose: 'maskable'
            }
          ],
          shortcuts: [
            {
              name: 'AR View',
              short_name: 'AR',
              url: '/ar',
              description: 'Open map in Augmented Reality view'
            },
            {
              name: 'New Note',
              short_name: 'New',
              url: '/?action=new',
              description: 'Drop a new sticky note'
            }
          ],
          screenshots: [
            {
              src: 'icon-512.svg',
              sizes: '512x512',
              type: 'image/svg+xml',
              form_factor: 'narrow'
            }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                }
              }
            },
            {
              urlPattern: /^https:\/\/firestore\.googleapis\.com/,
              handler: 'NetworkOnly',
            }
          ]
        }
      })
    ],
    define: {
      __BUILD_INFO__: JSON.stringify(info),
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(
        env.GOOGLE_MAPS_PLATFORM_KEY ||
          process.env.GOOGLE_MAPS_PLATFORM_KEY ||
          env.VITE_GOOGLE_MAPS_API_KEY ||
          process.env.VITE_GOOGLE_MAPS_API_KEY ||
          env.GOOGLE_MAPS_API_KEY ||
          process.env.GOOGLE_MAPS_API_KEY ||
          ''
      ),
      'process.env.GOOGLE_MAPS_MAP_ID': JSON.stringify(
        env.GOOGLE_MAPS_MAP_ID ||
          process.env.GOOGLE_MAPS_MAP_ID ||
          env.VITE_GOOGLE_MAPS_MAP_ID ||
          process.env.VITE_GOOGLE_MAPS_MAP_ID ||
          env.GOOGLE_MAPS_PLATFORM_MAP_ID ||
          process.env.GOOGLE_MAPS_PLATFORM_MAP_ID ||
          ''
      ),
      'process.env.RECAPTCHA_ENTERPRISE_SITE_KEY': JSON.stringify(
        env.RECAPTCHA_ENTERPRISE_SITE_KEY ||
          process.env.RECAPTCHA_ENTERPRISE_SITE_KEY ||
          env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
          process.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
          env.APP_CHECK_SITE_KEY ||
          process.env.APP_CHECK_SITE_KEY ||
          env.VITE_APP_CHECK_SITE_KEY ||
          process.env.VITE_APP_CHECK_SITE_KEY ||
          ''
      ),
      'process.env.APP_CHECK_PROVIDER': JSON.stringify(
        env.APP_CHECK_PROVIDER ||
          process.env.APP_CHECK_PROVIDER ||
          env.VITE_APP_CHECK_PROVIDER ||
          process.env.VITE_APP_CHECK_PROVIDER ||
          ''
      ),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom'],
            'firebase-vendor': [
              'firebase/app',
              'firebase/app-check',
              'firebase/auth',
              'firebase/firestore',
              'firebase/functions',
              'firebase/analytics',
              'firebase/remote-config',
              'firebase/performance',
            ],
            'google-maps-vendor': ['@vis.gl/react-google-maps'],
            'ui-vendor': ['lucide-react', 'motion/react'],
            'editor-vendor': [
              '@tiptap/react',
              '@tiptap/starter-kit',
              '@tiptap/markdown',
              'react-markdown',
            ],
            'i18n-vendor': ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
            'qr-vendor': ['html5-qrcode', 'qrcode.react'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
