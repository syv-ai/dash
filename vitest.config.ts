import { defineConfig } from 'vitest/config';
import { realpathSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import baseline from './scripts/guard/baseline.json';

function longTmp() {
  const dir = realpathSync.native(tmpdir());
  return { TEMP: dir, TMP: dir };
}

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Locally the suite shares the machine with dev Dash and other agents' runs,
    // where an uncapped pool starves them and trips timing tests; a CI runner is the job's own.
    maxWorkers: process.env.CI ? undefined : 4,
    // Starting a process takes several times as long on Windows, and a test of
    // git's behaviour starts dozens.
    testTimeout: process.platform === 'win32' ? 20_000 : 5_000,
    env: {
      // The tests' own repos: Git for Windows checks out CRLF unless told not to. This
      // outranks a repo's own config and any GIT_CONFIG_* the caller set, so no test
      // covers Dash's diff and stage under autocrlf=true, Git for Windows' default.
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.autocrlf',
      GIT_CONFIG_VALUE_0: 'false',
      // Windows' temp dir can be an 8.3 name (C:\Users\RUNNER~1\…), which git and a
      // realpath spell out, so paths under it would not compare equal.
      ...(process.platform === 'win32' ? longTmp() : {}),
    },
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
