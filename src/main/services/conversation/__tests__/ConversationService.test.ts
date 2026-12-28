import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock, SessionVersion } from '@shared/conversation/dock';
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
  onRestarting: (_taskId: string) => {},
  rows: [] as {
    home: string;
    id: string;
    name: string;
    pid?: number;
    state?: string;
    status?: string;
  }[],
  shelved: false,
  isCurrent: false,
  attachBridge: vi.fn(async () => true),
  capture: vi.fn(),
  reportFindings: vi.fn(),
  commands: null as object[] | null,
  screen: null as { lines: string[]; cursor: { x: number; y: number } } | null,
}));

vi.mock('@main/services/session', () => ({
  UntrustedWorkspaceError: class extends Error {},
  activityFromSupervisor: (row?: { status?: string }) => ({ state: row?.status ?? 'idle' }),
  isJobRunning: (row: { pid?: number; state?: string }) =>
    row.pid !== undefined && row.state !== 'stopped',
  ptyRegistry: {
    onRemoved: (heard: (removed: Removed) => void) => (h.onRemoved = heard),
    readScreen: async () => h.screen,
    write: () => {},
  },
  supervisorService: {
    getSessions: () => h.rows,
    on: (_event: string, heard: () => void) => (h.onSessions = heard),
  },
  taskSessionService: {
    attachBridge: h.attachBridge,
    isOnCurrentSettings: () => h.isCurrent,
    closeBridge: async () => {},
    onRestarting: (heard: (taskId: string) => void) => (h.onRestarting = heard),
  },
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
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: h.capture } }));
vi.mock('@main/claudeContract/claudeVersions', async (original) => ({
  ...(await original<object>()),
  claudeVersionFor: () => '99.1.0',
}));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: h.reportFindings }));
vi.mock('../LiveConversations', () => ({
  liveConversations: { commandsOf: () => h.commands },
}));

const RUNNING = { home: 'work', id: 'job-1', name: 'T1', pid: 7 };
const settled = () => new Promise((resolve) => setTimeout(resolve));

let dock: Dock;
let claude: SessionVersion;
beforeEach(async () => {
  h.rows = [RUNNING];
  h.shelved = false;
  h.isCurrent = false;
  h.attachBridge.mockReset().mockResolvedValue(false);
  const stop = conversationService.show('t1', (next, version) => {
    dock = next;
    claude = version;
  });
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

  it.each(['busy', 'waiting'])('is not tried while it is %s', async (status) => {
    h.rows = [{ ...RUNNING, status }];
    h.onSessions();
    await settled();
    expect(h.attachBridge).not.toHaveBeenCalled();
    h.rows = [{ ...RUNNING, status: 'idle' }];
    h.onSessions();
    expect(dock.kind).toBe('switching');
    await settled();
    expect(h.attachBridge).toHaveBeenCalledTimes(1);
  });

  it('is attached mid-turn once it has changed over', async () => {
    h.rows = [{ ...RUNNING, status: 'waiting' }];
    h.isCurrent = true;
    h.onSessions();
    await settled();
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

  it('is attached to what comes of a restart, though its old job is listed stopped meanwhile', async () => {
    let restarted!: (attached: boolean) => void;
    h.attachBridge.mockReturnValue(new Promise((resolve) => (restarted = resolve)));
    h.onRestarting('t1');
    await settled();
    h.rows = [{ ...RUNNING, state: 'stopped' }];
    h.onSessions();
    expect(dock.kind).toBe('starting');
    restarted(true);
    await settled();
    expect(h.attachBridge).toHaveBeenCalledTimes(1);
    expect(dock.kind).toBe('starting');
  });

  it.each([
    ['asleep', () => (h.rows = [{ ...RUNNING, state: 'stopped' }])],
    ['archived', () => (h.shelved = true)],
  ])('is not woken by a restart while %s', async (_, change) => {
    change();
    h.onRestarting('t1');
    await settled();
    expect(h.attachBridge).not.toHaveBeenCalled();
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

it('says that a session runs a Claude Code its reading was not checked with', () => {
  expect(claude).toMatchObject({ version: '99.1.0', isUntested: true });
});

describe('what the person sends', () => {
  const shown = async (...lines: string[]) => {
    h.screen = { lines: [...lines, ' T1', '$'], cursor: { x: 1, y: lines.length + 1 } };
    h.attachBridge.mockResolvedValue(true);
    await conversationService.reopen('t1');
    await conversationService.interrupt('t1');
    h.reportFindings.mockClear();
    h.capture.mockClear();
  };
  const send = () => conversationService.send('t1', { text: 'hi', pasted: [] });
  const reported = () =>
    h.reportFindings.mock.calls.map(([source, [finding], version]) => [
      source,
      (finding as { path: string }).path,
      version,
    ]);

  it('is counted where it is not taken, and tells of a mode in words Dash does not know', async () => {
    await shown('Worked for 1s · done 1:00 AM', 'calm mode is on');
    // Keys go nowhere here, so nothing typed ever shows.
    await expect(send()).rejects.toThrow("didn't take that");
    expect(h.capture.mock.calls).toEqual([['conversation_input_refused', { do: 'send' }]]);
    expect(reported()).toEqual([['screen', 'compose.mode', '99.1.0']]);
  });

  it('tells of a mod that never spoke, once it had the time to', async () => {
    await shown('manual mode on');
    await expect(send()).rejects.toThrow();
    expect(reported()).toEqual([]);
    const later = Date.now() + 60_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    const sent = send();
    now.mockRestore();
    await expect(sent).rejects.toThrow();
    expect(reported()).toEqual([['mod', 'commands', '99.1.0']]);
  });
}, 20_000);
