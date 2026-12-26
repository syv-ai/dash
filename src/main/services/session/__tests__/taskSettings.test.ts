import { describe, it, expect, vi, afterAll } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const userData = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }));

import { isCurrentGeneration, settingsGeneration, writeTaskSettings } from '../taskSettings';

userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-task-settings-'));
afterAll(() => fs.rmSync(userData.dir, { recursive: true, force: true }));

describe('writeTaskSettings', () => {
  it("writes the task's --settings file under this Dash's own data folder", () => {
    // Each Dash (installed app, dev build) has its own: a dispatch from one
    // points the job at that one's file.
    const file = writeTaskSettings('t1', { env: { DASH_CALLER: 'task:t1' } });
    expect(file).toBe(path.join(userData.dir, 'task-settings', 't1.json'));
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ env: { DASH_CALLER: 'task:t1' } });
  });

  it.skipIf(windowsLacks('file modes'))('keeps the file to the user (0600)', () => {
    expect(fs.statSync(writeTaskSettings('t1', {})).mode & 0o777).toBe(0o600);
  });
});

describe('the generation a job started on', () => {
  it.each([true, false])('is current for the way it runs, conversation: %s', (asConversation) => {
    const generation = settingsGeneration(asConversation);
    expect(isCurrentGeneration(generation, asConversation)).toBe(true);
    expect(isCurrentGeneration(generation, !asConversation)).toBe(false);
  });

  it('is not current when none is recorded, or an older one', () => {
    for (const asConversation of [true, false]) {
      expect(isCurrentGeneration(0, asConversation)).toBe(false);
      const older = settingsGeneration(asConversation) - (asConversation ? -1 : 1);
      expect(isCurrentGeneration(older, asConversation)).toBe(false);
    }
  });
});
