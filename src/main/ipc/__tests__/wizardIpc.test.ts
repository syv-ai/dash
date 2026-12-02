import { describe, it, expect, vi } from 'vitest';

/*
 * The renderer asks for a task's wizards on every task switch and leaves the
 * dedupe to main (renderer wizardKick, race #16): requestStart checks the
 * engagement and start marks it pending in one synchronous stretch, so a
 * second request for the same task sees it live. This pins that reliance;
 * the host here records pending at start entry, as WizardHost.start does.
 */

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));

const host = vi.hoisted(() => {
  const live = new Set<string>();
  return {
    live,
    started: [] as string[],
    reloadSettled: () => Promise.resolve(),
    isLive: (featureId: string, taskId: string) => live.has(`${featureId}:${taskId}`),
    isActive: () => false,
    isProjectSnoozed: () => false,
    start(opts: { key: string }) {
      live.add(opts.key);
      host.started.push(opts.key);
      return new Promise((resolve) => setTimeout(() => resolve({ taskId: opts.key }), 5));
    },
  };
});

vi.mock('@main/wizard', async (importActual) => ({
  decideWizardStart: (await importActual<typeof import('@main/wizard')>()).decideWizardStart,
  wizardHost: () => host,
  getWizard: () => ({
    startOpts: (p: { featureId: string; taskId: string }) => ({
      key: `${p.featureId}:${p.taskId}`,
    }),
  }),
}));
vi.mock('@main/db', () => ({ DatabaseService: { isFeatureDismissed: () => false } }));
vi.mock('@main/services/session', () => ({ getDrawerTabs: vi.fn() }));

import { ipcMain } from 'electron';
import { registerWizardIpc } from '../wizardIpc';

describe('wizard:requestStart', () => {
  it('two requestStart calls for one task start once', async () => {
    registerWizardIpc();
    const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === 'wizard:requestStart');
    const request = (raw: unknown) =>
      Promise.resolve(call![1]({} as Electron.IpcMainInvokeEvent, raw));
    const payload = {
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
      taskName: 'T',
      projectName: 'P',
      cwd: '/w',
    };
    const [a, b] = await Promise.all([request(payload), request(payload)]);
    expect(host.started).toEqual(['ports:t1']);
    expect([a, b]).toContainEqual({
      success: true,
      data: { started: false, reason: 'already-active' },
    });
  });
});
