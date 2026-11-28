import { defineConfig, type EnvironmentModuleNode, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

const BOOT = '/src/renderer/app/boot.ts';

/** Whether `boot.ts` imports the module through plain `.ts` files only (a `.tsx` is a refresh boundary). */
function reachesBoot(start: EnvironmentModuleNode[]): boolean {
  const seen = new Set<EnvironmentModuleNode>();
  const queue = [...start];
  for (let module = queue.pop(); module; module = queue.pop()) {
    if (seen.has(module) || module.file?.endsWith('.tsx')) continue;
    seen.add(module);
    if (module.file?.endsWith(BOOT)) return true;
    queue.push(...module.importers);
  }
  return false;
}

/**
 * A store or boot module is never hot-swapped: a change to one (or to a `.ts`
 * file it imports) reloads the page. A swapped store would start empty, with
 * its `init` never run and the old one's subscriptions still attached; a
 * reload is always safe (`app/boot.ts`).
 */
function reloadOnBootModuleChange(): Plugin {
  return {
    name: 'dash:reload-on-boot-module-change',
    hotUpdate({ modules }) {
      if (this.environment.name !== 'client' || !reachesBoot(modules)) return;
      this.environment.hot.send({ type: 'full-reload' });
      return [];
    },
  };
}

export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [react(), reloadOnBootModuleChange()],
  root: './src/renderer',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/monaco-editor/') || id.includes('/@monaco-editor/react/')) {
            return 'monaco';
          }
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      '@main': resolve(__dirname, './src/main'),
      '@renderer': resolve(__dirname, './src/renderer'),
      '@shared': resolve(__dirname, './src/shared'),
    },
  },
  server: {
    port: 3000,
  },
}));
