import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const m = vi.hoisted(() => ({ userData: '', listing: '[]' }));
vi.mock('electron', () => ({
  app: {
    getPath: () => m.userData,
    getLocale: () => 'en-US',
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: {},
}));
vi.mock('@main/utils/cliExec', () => ({
  execCli: async () => ({ stdout: m.listing, stderr: '' }),
}));
vi.mock('@main/services/claude/claudeCli', () => ({
  findClaudePath: async () => '/usr/local/bin/claude',
}));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: vi.fn() } }));

import { databaseService } from '@main/db';
import { DEFAULT_HOME } from '@main/services/claude';
import { adoptSession } from '../taskLifecycle';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-adopt-totals-'));
  m.userData = path.join(root, 'userData');
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'));
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
});

afterEach(() => {
  databaseService.close();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('adoptSession', () => {
  it('counts what the session used before it was a task, with no hook or launch to ask for it', async () => {
    const cwd = path.join(root, 'plain');
    fs.mkdirSync(cwd);
    const file = path.join(DEFAULT_HOME.projectDir(cwd), 's1.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const usage = { input_tokens: 150, output_tokens: 0 };
    const message = { role: 'assistant', content: [], model: 'claude-sonnet-4-6', usage };
    fs.writeFileSync(
      file,
      JSON.stringify({ uuid: 'u1', type: 'assistant', requestId: 'r1', message }) + '\n',
    );
    databaseService
      .sqlite()
      .prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', ?)`)
      .run(root);
    m.listing = JSON.stringify([{ id: 'j1', sessionId: 's1', cwd, kind: 'background', pid: 1 }]);

    const task = await adoptSession('p1', { home: 'default', jobId: 'j1' });

    await vi.waitFor(() => expect(databaseService.getTask(task.id)!.totalTokens).toBe(150));
  });
});
