import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

/** Electron loads `DASH_DEV_URL` (else port 3000), so Vite serves exactly
 *  that port: on any other, a server left over on it would be loaded instead. */
const DEV_PORT = Number(new URL(process.env.DASH_DEV_URL ?? 'http://localhost:3000').port);

export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [react()],
  root: './src/renderer',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    // Written beside the bundle and named nowhere in it: an error report holds
    // the bundle's frames, which only these read back to source. Not packaged
    // (package.json `files`); CI keeps them and uploads them to PostHog (build.yml).
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        // An id in each script and its map: an error report's frames carry the
        // script's (rendererChunkId.ts), and PostHog finds the map by it.
        sourcemapDebugIds: true,
        manualChunks(id) {
          if (id.includes('/monaco-editor/') || id.includes('/@monaco-editor/react/')) {
            return 'monaco';
          }
          return undefined;
        },
      },
    },
  },
  // Monaco's workers are bundled apart, on none of the output options above.
  worker: { rolldownOptions: { output: { sourcemapDebugIds: true } } },
  resolve: {
    alias: {
      '@main': resolve(__dirname, './src/main'),
      '@renderer': resolve(__dirname, './src/renderer'),
      '@shared': resolve(__dirname, './src/shared'),
    },
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
  },
}));
