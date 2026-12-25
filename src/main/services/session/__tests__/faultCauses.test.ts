import { describe, expect, it, vi } from 'vitest';
import { isExpected } from '@shared/caught';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0', isPackaged: false, on: () => {} },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {},
  powerMonitor: { on: () => {} },
  safeStorage: {},
  utilityProcess: {},
}));

import { ScratchNotKeptError } from '../keptScratch';
import { TaskSettingsError } from '../TaskSessionService';

const refused = Object.assign(new Error('EPERM'), { code: 'EPERM' });
const absent = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });

describe.each([
  ['TaskSettingsError', (cause: unknown) => new TaskSettingsError(cause)],
  ['ScratchNotKeptError', (cause: unknown) => new ScratchNotKeptError('/scratch', cause)],
])('%s', (_name, made) => {
  it('is a fault when what it was made of is one', () => {
    expect(isExpected(made(refused))).toBe(false);
    expect(isExpected(made(new TypeError('a bug')))).toBe(false);
    expect(isExpected(made(absent))).toBe(true);
  });
});
