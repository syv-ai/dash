import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/*
 * The renderer asks for a task's wizards on every task switch and leaves the
 * dedupe to main (renderer wizardKick): requestStart checks the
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
    start(opts: { featureId: string; taskId: string }) {
      const key = `${opts.featureId}:${opts.taskId}`;
      live.add(key);
      host.started.push(key);
      return new Promise((resolve) => setTimeout(() => resolve({ taskId: opts.taskId }), 5));
    },
  };
});

vi.mock('@main/wizard', async (importActual) => ({
  ...(await importActual<typeof import('@main/wizard')>()),
  wizardHost: () => host,
}));
vi.mock('@main/db', () => ({ DatabaseService: { isFeatureDismissed: () => false } }));
vi.mock('@main/services/session', () => ({ getDrawerTabs: vi.fn() }));

import { ipcMain } from 'electron';
import { registerWizardIpc } from '../wizardIpc';
import { registerPortsWizard } from '@main/wizard';

registerPortsWizard();
registerWizardIpc();

function handler(channel: string) {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  return (raw: unknown) => Promise.resolve(call![1]({} as Electron.IpcMainInvokeEvent, raw));
}
const requestStart = handler('wizard:requestStart');
const completed = handler('wizard:completed');

let cwd: string;

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wizard-ipc-'));
  host.live.clear();
  host.started.length = 0;
});

afterEach(() => {
  fs.rmSync(cwd, { recursive: true, force: true });
});

function payload(over: Record<string, unknown> = {}) {
  return {
    featureId: 'ports',
    taskId: 't1',
    projectId: 'p1',
    taskName: 'T',
    projectName: 'P',
    cwd,
    ...over,
  };
}

function usePorts(): void {
  fs.writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ devDependencies: { vite: '^5.0.0' } }),
  );
}

function writePortsJson(): void {
  fs.mkdirSync(path.join(cwd, '.dash'));
  fs.writeFileSync(path.join(cwd, '.dash', 'ports.json'), '{"services":[]}');
}

describe('wizard:requestStart', () => {
  it('two requestStart calls for one task start once', async () => {
    usePorts();
    const [a, b] = await Promise.all([requestStart(payload()), requestStart(payload())]);
    expect(host.started).toEqual(['ports:t1']);
    expect([a, b]).toContainEqual({
      success: true,
      data: { started: false, reason: 'already-active' },
    });
  });

  it('declines a project without port-using services, and starts it when forced', async () => {
    expect(await requestStart(payload())).toEqual({
      success: true,
      data: { started: false, reason: 'not-relevant' },
    });
    expect(await requestStart(payload({ force: true }))).toEqual({
      success: true,
      data: { started: true },
    });
    expect(host.started).toEqual(['ports:t1']);
  });

  it('declines a worktree that already has its ports config', async () => {
    usePorts();
    writePortsJson();
    expect(await requestStart(payload())).toEqual({
      success: true,
      data: { started: false, reason: 'not-relevant' },
    });
  });

  it('refuses a feature with no wizard', async () => {
    expect(await requestStart(payload({ featureId: 'nope' }))).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(host.started).toEqual([]);
  });
});

describe('wizard:completed', () => {
  it('is true once the worktree has its ports config', async () => {
    expect(await completed({ featureId: 'ports', cwd })).toEqual({ success: true, data: false });
    writePortsJson();
    expect(await completed({ featureId: 'ports', cwd })).toEqual({ success: true, data: true });
  });

  it('is false for a feature with no wizard', async () => {
    writePortsJson();
    expect(await completed({ featureId: 'nope', cwd })).toEqual({ success: true, data: false });
  });
});
