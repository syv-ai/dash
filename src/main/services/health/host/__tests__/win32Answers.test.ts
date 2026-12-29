import { beforeEach, expect, it, vi } from 'vitest';

const ask = vi.hoisted(() => vi.fn());
vi.mock('../win32Helper', () => ({
  ListHelper: vi.fn(function () {
    return { ask };
  }),
}));

import { ExpectedError } from '@shared/caught';
import { UnfinishedProcessList, type ProcRow } from '../types';
import { win32 } from '../win32';

beforeEach(() => {
  ask.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

it('has no list where PowerShell is refused or lists nothing, and a failed one where it is slow', async () => {
  ask.mockRejectedValueOnce(new ExpectedError('PowerShell did not start'));
  await expect(win32.list()).resolves.toBeNull();
  ask.mockResolvedValueOnce([]);
  await expect(win32.list()).resolves.toBeNull();
  ask.mockRejectedValueOnce(new UnfinishedProcessList('slow'));
  await expect(win32.list()).rejects.toThrow(UnfinishedProcessList);
});

it('tells a window of a program’s own from its console’s, and counts what is not answered', async () => {
  const row = (pid: number, ppid: number, command: string): ProcRow => ({
    pid,
    ppid,
    command,
    rssKb: 0,
    startedAt: 0,
    leadsSession: false,
  });
  const rows = [
    row(1, 0, 'cmd.exe'),
    row(2, 1, 'msedge.exe'),
    row(3, 1, 'node.exe serve.js'),
    row(4, 3, '\\??\\C:\\Windows\\system32\\conhost.exe 0x4'),
    row(5, 1, 'gone.exe'),
  ];
  ask.mockResolvedValueOnce(['1\t0', '2\t1', '3\t1', '4\t0']);
  const windowed = await win32.windowsOf!(rows, new Set([1, 2, 3, 4, 5]));
  expect([...windowed]).toEqual([2, 5]);
  expect(ask.mock.calls[0]).toEqual([new Set([1, 2, 3, 4, 5])]);
});
