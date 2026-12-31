import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import stylex from '@stylexjs/unplugin';
import {
  createPraxisVitePlugins,
  getPraxisViteResolve,
} from '../../../../Praxis/packages/praxis-themes/vite.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = __dirname;
const repoRoot = path.resolve(__dirname, '../..');
const devRoot = path.resolve(repoRoot, '../..');

const praxisRoot = path.resolve(devRoot, 'Praxis');
const aweRoot = path.resolve(devRoot, 'awe_main');

const praxisVite = getPraxisViteResolve([
  { find: '@awe/core/engine', replacement: path.resolve(aweRoot, 'packages/awe-core/dist/engine.js') },
  { find: '@awe/core/shapes', replacement: path.resolve(aweRoot, 'packages/awe-core/dist/shapes.js') },
  { find: '@awe/core', replacement: path.resolve(aweRoot, 'packages/awe-core/dist/index.js') },
  { find: '@awe/dom/styles.css', replacement: path.resolve(aweRoot, 'packages/awe-dom/dist/awe.css') },
  { find: '@awe/dom', replacement: path.resolve(aweRoot, 'packages/awe-dom/dist/index.js') },
  { find: '@awe/react', replacement: path.resolve(aweRoot, 'packages/awe-react/dist/index.js') },
  { find: '@', replacement: path.resolve(appRoot, 'src') },
]);

const appPkg = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'),
) as { version: string };

export default defineConfig(({ mode }) => ({
  clearScreen: false,
  define: {
    __VVAULT_NIGHTLY__: JSON.stringify(mode === 'nightly'),
    __APP_VERSION__: JSON.stringify(appPkg.version),
  },
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: [repoRoot, praxisRoot, aweRoot],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3400',
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3400',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    // StyleX MUST run before React/Fast Refresh so stylex.create() compiles cleanly
    ...createPraxisVitePlugins(stylex),
    react(),
  ],
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      '@stylexjs/stylex',
      '@astryxdesign/core',
      'lucide-react',
      'zustand',
      'motion',
    ],
    alias: praxisVite.resolve.alias,
  },
  optimizeDeps: {
    exclude: [...praxisVite.optimizeDeps.exclude, '@awe/core', '@awe/dom', '@awe/react'],
  },
  build: {
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('\\react\\') ||
              id.includes('/react/') ||
              id.includes('\\react-dom\\') ||
              id.includes('/react-dom/') ||
              id.includes('zustand')
            ) {
              return 'react-vendor';
            }
            if (id.includes('lucide-react')) return 'icons-vendor';
            if (id.includes('@tanstack')) return 'tanstack-vendor';
            if (id.includes('@tauri-apps')) return 'tauri-vendor';
          }
          if (id.includes('awe_main')) return 'awe-vendor';
          if (id.includes('@astryxdesign') || id.includes('astryx')) return 'astryx-vendor';
          if (id.includes('Praxis') || id.includes('@praxis')) return 'praxis-vendor';
          return undefined;
        },
      },
    },
  },
}));
