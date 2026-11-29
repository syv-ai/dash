import { describe, it, expect, vi, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const userData = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }));

import { writeTaskSettings } from '../taskSettings';

userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-task-settings-'));
afterAll(() => fs.rmSync(userData.dir, { recursive: true, force: true }));

describe('writeTaskSettings', () => {
  it("writes the task's --settings file under this Dash's own data folder, 0600", () => {
    // Each Dash (installed app, dev build) has its own: a dispatch from one
    // points the job at that one's file.
    const file = writeTaskSettings('t1', { env: { DASH_CALLER: 'task:t1' } });
    expect(file).toBe(path.join(userData.dir, 'task-settings', 't1.json'));
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ env: { DASH_CALLER: 'task:t1' } });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});
