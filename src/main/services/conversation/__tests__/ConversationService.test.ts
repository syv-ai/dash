import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';
import { jobKey } from '@shared/supervisor';
import { conversationService } from '../ConversationService';

/* What reaches a dock from the sessions around it: listings, and clients taken away. */

interface Removed {
  id: string;
  kind: string;
  reattach: boolean;
}
const h = vi.hoisted(() => ({
  onRemoved: (_removed: Removed) => {},
  onSessions: () => {},
  rows: [] as { home: string; id: string; name: string; pid?: number; state?: string }[],
  shelved: false,
  attachBridge: vi.fn(async () => true),
}));

vi.mock('@main/services/session', () => ({
  UntrustedWorkspaceError: class extends Error {},
  isJobRunning: (row: { pid?: number; state?: string }) =>
    row.pid !== undefined && row.state !== 'stopped',
  ptyRegistry: {
    onRemoved: (heard: (removed: Removed) => void) => (h.onRemoved = heard),
    readScreen: async () => null,
    write: () => {},
  },
  supervisorService: {
    getSessions: () => h.rows,
    on: (_event: string, heard: () => void) => (h.onSessions = heard),
  },
  taskSessionService: { attachBridge: h.attachBridge, closeBridge: async () => {} },
}));
vi.mock('@main/db', () => ({
  databaseService: {
    getTask: () => ({ id: 't1', name: 'T1', jobId: 'job-1', sessionHome: 'work' }),
    isTaskShelved: () => h.shelved,
  },
}));
vi.mock('@main/services/claude', () => ({
  jobOf: (task?: { jobId: string; sessionHome: string }) =>
    task ? { home: { id: task.sessionHome }, id: task.jobId } : null,
  keyOf: (job: { home: { id: string }; id: string }) =>
    jobKey({ home: job.home.id, jobId: job.id }),
}));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: () => {} } }));
vi.mock('@main/claudeContract/claudeVersions', () => ({ claudeVersionFor: () => null }));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: () => {} }));

const RUNNING = { home: 'work', id: 'job-1', name: 'T1', pid: 7 };
const settled = () => new Promise((resolve) => setTimeout(resolve));

let dock: Dock;
beforeEach(async () => {
  h.rows = [RUNNING];
  h.shelved = false;
  h.attachBridge.mockReset().mockResolvedValue(false);
  const stop = conversationService.show('t1', (next) => (dock = next));
  await settled();
  h.attachBridge.mockClear();
  return stop;
});

describe('a session that waits to change over', () => {
  it('is tried again at each listing, and not once it has', async () => {
    expect(dock.kind).toBe('switching');
    h.attachBridge.mockResolvedValue(true);
    h.onSessions();
    await settled();
    h.onSessions();
    expect(h.attachBridge).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['put to sleep', () => (h.rows = [{ ...RUNNING, state: 'stopped' }])],
    ['archived', () => (h.shelved = true)],
  ])('is left asleep when it was %s meanwhile', async (_, change) => {
    change();
    h.onSessions();
    await settled();
    expect(h.attachBridge).not.toHaveBeenCalled();
    expect(dock).toEqual({ kind: 'detached', problem: null });
  });

  it("is not taken for another account's job of the same id", async () => {
    h.rows = [{ ...RUNNING, home: 'default', state: 'stopped' }, RUNNING];
    h.onSessions();
    await settled();
    expect(h.attachBridge).toHaveBeenCalledTimes(1);
    expect(dock.kind).toBe('switching');
  });

  it('waits on while its job is being replaced', async () => {
    h.rows = [];
    h.onSessions();
    await settled();
    expect(h.attachBridge).not.toHaveBeenCalled();
    expect(dock.kind).toBe('switching');
  });
});

it('is attached again after a restart, even one that takes its client mid-attach', async () => {
  h.attachBridge.mockImplementationOnce(async () => {
    h.onRemoved({ id: 't1', kind: 'bridge', reattach: true });
    return true;
  });
  await conversationService.reopen('t1');
  await settled();
  expect(h.attachBridge).toHaveBeenCalledTimes(2);
});
