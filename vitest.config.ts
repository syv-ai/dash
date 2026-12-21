import { defineConfig } from 'vitest/config';
import path from 'path';
import baseline from './scripts/guard/baseline.json';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Locally the suite shares the machine with dev Dash and other agents' runs,
    // where an uncapped pool starves them and trips timing tests; a CI runner is the job's own.
    maxWorkers: process.env.CI ? undefined : 4,
    // Only run TS sources, never the compiled copies in dist/ that `build:main`
    // emits (Vitest 4 would otherwise pick up dist/**/*.test.js as duplicates).
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.ts'],
    // `pnpm verify` and `pnpm test:coverage`. Floors come from scripts/guard/baseline.json and
    // are raised by hand at phase ends, never auto-updated.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['**/__tests__/**', 'src/types/**', 'src/renderer/app/gallery/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
      thresholds: baseline.coverage,
    },
  },
  resolve: {
    alias: {
      '@main': path.resolve(__dirname, 'src/main'),
      '@renderer': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
});
