import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import stylex from '@stylexjs/unplugin';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = __dirname;
const repoRoot = path.resolve(__dirname, '../..');
const devRoot = path.resolve(repoRoot, '../..');

const praxisRoot = path.resolve(devRoot, 'Praxis');
const praxisTokensPath = path.resolve(praxisRoot, 'packages/praxis-themes/src/tokens.stylex.ts');
const praxisStylexThemesPath = path.resolve(praxisRoot, 'packages/praxis-themes/src/stylexThemes.ts');
const praxisTexturesPath = path.resolve(praxisRoot, 'packages/praxis-themes/src/textures.css');
const praxisThemesEntry = path.resolve(praxisRoot, 'packages/praxis-themes/src/index.ts');
const praxisCoreEntry = path.resolve(praxisRoot, 'packages/praxis-core/src/index.ts');

const aweRoot = path.resolve(devRoot, 'awe_main');
const aweCoreEntry = path.resolve(aweRoot, 'packages/awe-core/index.ts');
const aweCoreEngineEntry = path.resolve(aweRoot, 'packages/awe-core/engine.ts');
const aweCoreStylesPath = path.resolve(aweRoot, 'src/toolkit/styles.css');
const aweExtendedAppFramePath = path.resolve(aweRoot, 'src/toolkit-extended/AppFrame.tsx');
const aweExtendedEntry = path.resolve(aweRoot, 'packages/awe-extended/index.ts');

export default defineConfig({
  clearScreen: false,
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
    stylex.vite({
      useCSSLayers: false,
      unstable_moduleResolution: {
        type: 'commonJS',
        rootDir: praxisRoot,
      },
      aliases: {
        '@praxis/themes/tokens.stylex': [praxisTokensPath],
        '@praxis/themes/stylexThemes': [praxisStylexThemesPath],
        '@praxis/themes': [praxisThemesEntry],
        '@praxis/core': [praxisCoreEntry],
      },
    }),
    tailwindcss(),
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
    alias: [
      { find: '@praxis/themes/tokens.stylex', replacement: praxisTokensPath },
      { find: '@praxis/themes/stylexThemes', replacement: praxisStylexThemesPath },
      { find: '@praxis/themes/textures.css', replacement: praxisTexturesPath },
      { find: '@praxis/themes', replacement: praxisThemesEntry },
      { find: '@praxis/core', replacement: praxisCoreEntry },
      { find: '@awe/core/styles.css', replacement: aweCoreStylesPath },
      { find: '@awe/core/engine', replacement: aweCoreEngineEntry },
      { find: '@awe/core', replacement: aweCoreEntry },
      { find: '@awe/extended/AppFrame', replacement: aweExtendedAppFramePath },
      { find: '@awe/extended', replacement: aweExtendedEntry },
      { find: '@', replacement: path.resolve(appRoot, 'src') },
    ],
  },
  optimizeDeps: {
    exclude: ['@praxis/core', '@praxis/themes', '@awe/core', '@awe/extended'],
  },
});
