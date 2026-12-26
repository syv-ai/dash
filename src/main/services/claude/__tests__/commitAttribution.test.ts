import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_HOME } from '../claudePaths';
import { readCommitAttribution } from '../commitAttribution';

let tmp: string;
let project: string;
let config: string;

function settings(dir: string, name: string, value: unknown): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-attribution-'));
  project = path.join(tmp, 'project');
  config = path.join(tmp, 'config');
  vi.stubEnv('CLAUDE_CONFIG_DIR', config);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('readCommitAttribution', () => {
  it("takes the project's setting over the user's", async () => {
    settings(path.join(project, '.claude'), 'settings.json', { attribution: { commit: 'team' } });
    settings(config, 'settings.json', { attribution: { commit: 'mine' } });
    expect(await readCommitAttribution(DEFAULT_HOME, project)).toBe('team');
  });

  it("falls back to the user's, an empty trailer included, and ignores Dash's local file", async () => {
    settings(path.join(project, '.claude'), 'settings.local.json', {
      attribution: { commit: 'dash' },
    });
    settings(config, 'settings.json', { attribution: { commit: '' } });
    expect(await readCommitAttribution(DEFAULT_HOME, project)).toBe('');
    expect(await readCommitAttribution(DEFAULT_HOME)).toBe('');
  });

  it('is null when no file names one', async () => {
    settings(config, 'settings.json', {});
    expect(await readCommitAttribution(DEFAULT_HOME, project)).toBeNull();
  });

  it('refuses a settings file that is not JSON, naming it', async () => {
    fs.mkdirSync(config, { recursive: true });
    const file = path.join(config, 'settings.json');
    fs.writeFileSync(file, '{');
    await expect(readCommitAttribution(DEFAULT_HOME)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining(`Can't read ${file}`),
    });
  });
});
