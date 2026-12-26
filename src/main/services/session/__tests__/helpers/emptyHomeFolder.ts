import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

/**
 * Gives each test of this file an empty home folder, as on a CI runner where
 * Claude Code has never run: none reads the person's own `~/.claude`.
 */
export function emptyHomeFolder(): void {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-home-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    vi.stubEnv('HOME', dir);
    vi.stubEnv('USERPROFILE', dir);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await removeDir(dir);
  });
}
