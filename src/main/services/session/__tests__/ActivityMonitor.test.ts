import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('electron', () => ({ default: {} }));
const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast }));

import {
  activityMonitor,
  activityEvents,
  toolInputSummary,
  SUBAGENT_QUIET_MS,
  TURN_SETTLE_MS,
  WAIT_LISTING_GRACE_MS,
} from '../ActivityMonitor';

beforeEach(() => {
  vi.useFakeTimers();
  // Tests that exercise the safety valve call activityMonitor.start() explicitly.
  broadcast.mockClear();
});

afterEach(() => {
  activityMonitor.stop();
  const activities = (activityMonitor as unknown as { activities: Map<string, unknown> })
    .activities;
  for (const id of activities.keys()) {
    activityMonitor.unregister(id);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ActivityMonitor — state transitions (hooks-only)', () => {
  it('registers a PTY in idle state', () => {
    activityMonitor.register('pty1', 12345);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('setBusy transitions idle → busy synchronously (no debounce)', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('busy');
  });

  it('setIdle transitions busy → idle', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setIdle('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('setWaitingForPermission transitions to waiting', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setWaitingForPermission('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('waiting');
  });

  // Live: a background subagent's permission prompt shows in the main
  // pane (PermissionRequest carries its agent_id). The main turn's Stop
  // that followed flipped the task to busy while the prompt still waited.
  it("the main turn ending leaves a subagent's prompt waiting", () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.subagentStart('pty1', 'a1');
    activityMonitor.setWaitingForPermission('pty1');
    activityMonitor.endTurn('pty1', ['a1']);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('waiting');
  });

  // PermissionRequest sets waiting at once; the permission_prompt
  // notification for the same prompt follows ~6 s later.
  it('a second signal for the same wait does not emit again', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setWaitingForPermission('pty1');
    broadcast.mockClear();
    activityMonitor.setWaitingForPermission('pty1');
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('resumeFromWait lifts a waiting task to busy once its prompt is answered', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setWaitingForPermission('pty1');
    activityMonitor.resumeFromWait('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('busy');
  });

  it('resumeFromWait leaves a task that is not waiting alone', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.resumeFromWait('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
    activityMonitor.setError('pty1', { type: 'server_error' });
    activityMonitor.resumeFromWait('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('error');
  });

  it('setError transitions to error and carries type + message', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setError('pty1', { type: 'rate_limit', message: 'Rate limited' });
    const info = activityMonitor.getAll()['pty1']!;
    expect(info.state).toBe('error');
    expect(info.error?.type).toBe('rate_limit');
    expect(info.error?.message).toBe('Rate limited');
  });

  it('setBusy clears prior error', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setError('pty1', { type: 'rate_limit' });
    activityMonitor.setBusy('pty1');
    const info = activityMonitor.getAll()['pty1']!;
    expect(info.state).toBe('busy');
    expect(info.error).toBeUndefined();
  });

  it('clearError puts back only a task still red with that error', () => {
    activityMonitor.register('pty1', 1);
    activityMonitor.register('pty2', 2);
    activityMonitor.setError('pty1', { type: 'rate_limit' });
    activityMonitor.setError('pty2', { type: 'server_error' });
    activityMonitor.clearError('pty1', 'rate_limit');
    activityMonitor.clearError('pty2', 'rate_limit');
    const all = activityMonitor.getAll();
    expect(all['pty1']).toMatchObject({ state: 'idle' });
    expect(all['pty1']!.error).toBeUndefined();
    expect(all['pty2']!.state).toBe('error');
  });

  it('setIdle on an already-idle PTY does not emit', () => {
    activityMonitor.register('pty1', 12345);
    const before = broadcast.mock.calls.length;
    activityMonitor.setIdle('pty1');
    expect(broadcast.mock.calls.length).toBe(before);
  });
});

describe('ActivityMonitor — tool tracking', () => {
  it('setToolStart transitions to busy immediately and sets the tool label', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'ls -la' });
    const info = activityMonitor.getAll()['pty1']!;
    expect(info.state).toBe('busy');
    expect(info.tool?.toolName).toBe('Bash');
    expect(info.tool?.label).toBe('ls -la');
  });

  it('setToolEnd clears the tool but keeps state busy', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'ls' });
    activityMonitor.setToolEnd('pty1', { toolName: 'Bash', toolInput: { command: 'ls' } });
    const info = activityMonitor.getAll()['pty1']!;
    expect(info.state).toBe('busy');
    expect(info.tool).toBeUndefined();
  });

  it('setIdle clears tool', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Read', { file_path: '/foo/bar.ts' });
    activityMonitor.setIdle('pty1');
    expect(activityMonitor.getAll()['pty1']!.tool).toBeUndefined();
  });

  it('keeps the tool a wait is about, the permission request naming it with its input', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'rm -rf build', description: 'Clean' });
    activityMonitor.setWaitingForPermission('pty1');
    expect(activityMonitor.getAll()['pty1']!.tool).toEqual({
      toolName: 'Bash',
      label: 'Clean',
      input: 'rm -rf build',
    });
    activityMonitor.setWaitingForPermission('pty1', {
      toolName: 'WebFetch',
      toolInput: { url: 'https://example.com', prompt: 'x' },
    });
    expect(activityMonitor.getAll()['pty1']!).toMatchObject({
      state: 'waiting',
      tool: { toolName: 'WebFetch', input: 'https://example.com' },
    });
  });

  it('a supervisor reading of waiting keeps the tool', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'make' });
    vi.advanceTimersByTime(10_000);
    activityMonitor.applySupervisor('pty1', { state: 'waiting', detail: 'permission' }, 5_000);
    expect(activityMonitor.getAll()['pty1']!.tool?.input).toBe('make');
  });
});

describe('toolInputSummary', () => {
  it('names what the call acts on, else its input as JSON, cut to 200', () => {
    expect(toolInputSummary(undefined)).toBeUndefined();
    expect(toolInputSummary({})).toBeUndefined();
    expect(toolInputSummary({ file_path: '/a.ts', old_string: 'x' })).toBe('/a.ts');
    expect(toolInputSummary({ questions: [1] })).toBe('{"questions":[1]}');
    const long = toolInputSummary({ command: 'x'.repeat(500) })!;
    expect(long).toHaveLength(200);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('ActivityMonitor — timing', () => {
  it('gives the last hook time, and the wait start only while waiting', () => {
    vi.setSystemTime(1_000_000);
    activityMonitor.ensure('pty1');
    expect(activityMonitor.getTiming()['pty1']).toEqual({ lastActiveAt: null, waitingSince: null });
    activityMonitor.setBusy('pty1');
    vi.setSystemTime(1_005_000);
    activityMonitor.setWaitingForPermission('pty1');
    expect(activityMonitor.getTiming()['pty1']).toEqual({
      lastActiveAt: 1_005_000,
      waitingSince: 1_005_000,
    });
    vi.setSystemTime(1_009_000);
    activityMonitor.setIdle('pty1');
    expect(activityMonitor.getTiming()['pty1']).toEqual({
      lastActiveAt: 1_009_000,
      waitingSince: null,
    });
  });
});

describe('ActivityMonitor — compacting', () => {
  it('sets and clears compacting flag', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setCompacting('pty1', true);
    expect(activityMonitor.getAll()['pty1']!.compacting).toBe(true);
    activityMonitor.setCompacting('pty1', false);
    expect(activityMonitor.getAll()['pty1']!.compacting).toBeUndefined();
  });

  it('clears tool when compacting starts', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'ls' });
    activityMonitor.setCompacting('pty1', true);
    expect(activityMonitor.getAll()['pty1']!.tool).toBeUndefined();
  });

  it('setIdle clears compacting flag', () => {
    activityMonitor.register('pty1', 12345);
    activityMonitor.setCompacting('pty1', true);
    activityMonitor.setIdle('pty1');
    expect(activityMonitor.getAll()['pty1']!.compacting).toBeUndefined();
  });
});

describe('ActivityMonitor — safety valve', () => {
  // 5 minutes silent (no hooks AND no PTY output) → forced idle.
  // The interval ticks every 30s, so advancing by `5 min + 30 s` is enough
  // to guarantee at least one tick fires after the threshold is exceeded.
  const SAFETY_VALVE_TRIGGER_MS = 5 * 60_000 + 30_000;

  it('forces busy → idle after 5 minutes of silence', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    expect(activityMonitor.getAll()['pty1']!.state).toBe('busy');

    vi.advanceTimersByTime(SAFETY_VALVE_TRIGGER_MS);

    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('forces waiting → idle after 5 minutes of silence', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');
    activityMonitor.setWaitingForPermission('pty1');

    vi.advanceTimersByTime(SAFETY_VALVE_TRIGGER_MS);

    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('does not fire on idle PTYs', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    vi.advanceTimersByTime(10 * 60_000);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('does not fire on error PTYs', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    activityMonitor.setError('pty1', { type: 'rate_limit' });
    vi.advanceTimersByTime(10 * 60_000);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('error');
  });

  it('noteData defers the safety valve', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');

    // 4 minutes pass with periodic PTY output every minute
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(60_000);
      activityMonitor.noteData('pty1');
    }
    expect(activityMonitor.getAll()['pty1']!.state).toBe('busy');

    // Now go silent — needs another full safety-valve window from the last noteData
    vi.advanceTimersByTime(SAFETY_VALVE_TRIGGER_MS);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });

  it('a hook event defers the safety valve', () => {
    activityMonitor.start();
    activityMonitor.register('pty1', 12345);
    activityMonitor.setBusy('pty1');

    vi.advanceTimersByTime(4 * 60_000);
    activityMonitor.setToolStart('pty1', 'Bash', { command: 'sleep 1000' });
    vi.advanceTimersByTime(4 * 60_000);
    // Still busy — the tool-start reset the silence clock to t=4min,
    // and only 4 more minutes have passed since then
    expect(activityMonitor.getAll()['pty1']!.state).toBe('busy');

    vi.advanceTimersByTime(SAFETY_VALVE_TRIGGER_MS);
    expect(activityMonitor.getAll()['pty1']!.state).toBe('idle');
  });
});

describe('ActivityMonitor — getAll', () => {
  it('exposes registered PTYs', () => {
    activityMonitor.register('a', 1);
    activityMonitor.register('b', 2);
    const all = activityMonitor.getAll();
    expect(all['a']).toBeDefined();
    expect(all['b']).toBeDefined();
  });
});

describe('ActivityMonitor — reported permission mode', () => {
  it('reports the mode the hooks name, and only a change re-emits', () => {
    activityMonitor.register('pty1', 1);
    expect(activityMonitor.getAll()['pty1']!.permissionMode).toBeUndefined();
    broadcast.mockClear();
    activityMonitor.notePermissionMode('pty1', 'bypassPermissions');
    expect(activityMonitor.getAll()['pty1']!.permissionMode).toBe('bypassPermissions');
    activityMonitor.notePermissionMode('pty1', 'bypassPermissions');
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('keeps the mode through a turn and forgets it for a replaced session', () => {
    activityMonitor.register('pty1', 1);
    activityMonitor.notePermissionMode('pty1', 'plan');
    activityMonitor.setBusy('pty1');
    expect(activityMonitor.getAll()['pty1']!.permissionMode).toBe('plan');
    activityMonitor.clearPermissionMode('pty1');
    expect(activityMonitor.getAll()['pty1']!.permissionMode).toBeUndefined();
  });

  it('ignores a task it does not track', () => {
    activityMonitor.notePermissionMode('nobody', 'auto');
    expect(activityMonitor.getAll()['nobody']).toBeUndefined();
  });
});

describe('ActivityMonitor — supervisor reconcile (applySupervisor)', () => {
  const POLL = 15_000;

  it('creates the entry on first reconcile and applies the supervisor state', () => {
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.has('t1')).toBe(true);
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
  });

  it('pushes a newly created entry to the renderer even when its state is the idle default', () => {
    // A task whose session is already idle when the listing first registers
    // it would otherwise never reach the renderer — no dot, no sleep button —
    // until its state changed (the renderer's initial fetch may predate it).
    activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
    expect(broadcast).toHaveBeenCalledWith(
      'pty:activity',
      expect.objectContaining({ t1: expect.objectContaining({ state: 'idle' }) }),
    );

    // Unchanged on the next poll: no redundant push.
    broadcast.mockClear();
    activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('keeps a fresh hook-driven busy/idle reading for one poll interval', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setToolStart('t1', 'Bash', { command: 'ls' });
    activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
    expect(activityMonitor.getAll()['t1']!.tool?.toolName).toBe('Bash');

    vi.advanceTimersByTime(POLL + 1);
    activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
    expect(activityMonitor.getAll()['t1']!.tool).toBeUndefined();
  });

  it('applies stopped, waiting and error immediately, with detail', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
    let info = activityMonitor.getAll()['t1']!;
    expect(info.state).toBe('stopped');
    expect(info.detail).toBe('Sleeping');

    activityMonitor.applySupervisor('t1', { state: 'waiting', detail: 'input needed' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('waiting');

    activityMonitor.applySupervisor(
      't1',
      { state: 'error', error: { type: 'supervisor', message: 'crashed' } },
      POLL,
    );
    info = activityMonitor.getAll()['t1']!;
    expect(info.state).toBe('error');
    expect(info.error).toEqual({ type: 'supervisor', message: 'crashed' });
  });

  it('lifts a stopped task to busy even when a hook spoke recently', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
    expect(activityMonitor.getAll()['t1']!.detail).toBeUndefined();
  });

  // The listing's `status` stays `busy` long after a turn ends (observed: ten
  // minutes at the prompt, and a `done` job for hours). Once a task's hooks
  // reach us they own the idle → busy transition; the listing may not undo a
  // Stop or an Escape interrupt after the freshness window closes.
  it('never promotes a hook-driven idle to busy, even after the freshness window', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setIdle('t1');
    vi.advanceTimersByTime(POLL + 1);
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
  });

  // Live: approving a permission prompt fires no hook until the tool
  // finishes, so the orb stayed purple while the command ran.
  it('lifts a waiting task to busy once the listing says the prompt was answered', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setToolStart('t1', 'Bash', { command: 'make' });
    activityMonitor.applySupervisor('t1', { state: 'waiting', detail: 'permission prompt' }, POLL);
    vi.advanceTimersByTime(POLL + 1);
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
  });

  // Live: denying a permission prompt is an interrupt and fires no
  // hook, so only the listing can say the wait is over. A hook spoke
  // seconds earlier (PermissionRequest, the permission_prompt notification),
  // which kept that reading out for a whole poll: a minute of false purple.
  describe('a wait the listing ends', () => {
    it('ends a hook-set wait when the listing says idle, though a hook just spoke', () => {
      activityMonitor.register('t1', 1);
      activityMonitor.setToolStart('t1', 'Bash', { command: 'touch x' });
      activityMonitor.setWaitingForPermission('t1');
      vi.advanceTimersByTime(WAIT_LISTING_GRACE_MS + 1);
      activityMonitor.setWaitingForPermission('t1'); // the ~6 s notification
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
    });

    it('lifts it to busy when the listing says the prompt was approved', () => {
      activityMonitor.register('t1', 1);
      activityMonitor.setToolStart('t1', 'Bash', { command: 'make' });
      activityMonitor.setWaitingForPermission('t1');
      vi.advanceTimersByTime(WAIT_LISTING_GRACE_MS + 1);
      activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
      expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
    });

    it('ignores a reading taken as the wait began: it may predate the prompt', () => {
      activityMonitor.register('t1', 1);
      activityMonitor.setToolStart('t1', 'Bash', { command: 'touch x' });
      activityMonitor.setWaitingForPermission('t1');
      vi.advanceTimersByTime(WAIT_LISTING_GRACE_MS - 1);
      activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
      expect(activityMonitor.getAll()['t1']!.state).toBe('waiting');
    });
  });

  // Live (2.1.332): denying a prompt ("No" by its number key, or by the
  // arrows and Enter) fires no hook, and only the listing ends the wait. The
  // user stopped the turn, so that idle is seen, as an interrupt is.
  describe('a wait the user denied', () => {
    function prompted(): void {
      activityMonitor.register('t1', 1);
      activityMonitor.setToolStart('t1', 'Bash', { command: 'date > /tmp/x' });
      activityMonitor.setWaitingForPermission('t1');
      vi.advanceTimersByTime(WAIT_LISTING_GRACE_MS + 1);
      activityMonitor.setWaitingForPermission('t1'); // the ~6 s notification
    }

    it('marks the idle the listing reports with no hook since the wait as interrupted', () => {
      prompted();
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']).toEqual({ state: 'idle', interrupted: true });
    });

    it('still does when the listing read a stale busy in between', () => {
      prompted();
      activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
      vi.advanceTimersByTime(POLL + 1);
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBe(true);
    });

    it('an approved prompt whose tool ran ends as a finished turn', () => {
      prompted();
      activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
      activityMonitor.setToolEnd('t1', {
        toolName: 'Bash',
        toolInput: { command: 'date > /tmp/x' },
      });
      vi.advanceTimersByTime(POLL + 1);
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    });

    it('an approved quick tool whose Stop lands before the listing is not interrupted', () => {
      prompted();
      activityMonitor.setToolEnd('t1', {
        toolName: 'Bash',
        toolInput: { command: 'date > /tmp/x' },
      });
      activityMonitor.endTurn('t1');
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    });

    // "No, and tell Claude what to do differently" goes on with the turn:
    // its end is Claude's own.
    it('a deny with feedback that Claude acts on ends as a finished turn', () => {
      prompted();
      activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
      activityMonitor.endTurn('t1');
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(activityMonitor.getAll()['t1']).toEqual({ state: 'idle' });
    });

    it('a later turn ending on the listing is not interrupted', () => {
      prompted();
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      activityMonitor.setBusy('t1');
      vi.advanceTimersByTime(POLL + 1);
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    });
  });

  // Live: the listing marks the job `failed` a second after StopFailure,
  // with no detail; the hook's error says why, so it stays.
  it("keeps a StopFailure's error when the listing reports the same failure", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setError('t1', { type: 'unknown', message: 'API Error: 400 bad' });
    activityMonitor.applySupervisor('t1', { state: 'error', error: { type: 'supervisor' } }, POLL);
    expect(activityMonitor.getAll()['t1']!.error).toEqual({
      type: 'unknown',
      message: 'API Error: 400 bad',
    });
  });

  // Live: after a 401 StopFailure the listing read idle 1.6 s later and
  // the red was gone. The session sits at its prompt either way; the error
  // stands until the user's next turn.
  it("keeps a StopFailure's error over the listing's idle or busy", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setError('t1', { type: 'authentication_failed' });
    vi.advanceTimersByTime(POLL + 1);
    activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('error');
    activityMonitor.setBusy('t1');
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
  });

  it("still lets a sleeping session's listing replace a StopFailure's error", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setError('t1', { type: 'rate_limit' });
    activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('stopped');
  });

  it("takes the listing's error for a failure no hook reported", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    vi.advanceTimersByTime(POLL + 1);
    activityMonitor.applySupervisor(
      't1',
      { state: 'error', error: { type: 'supervisor', message: 'exited' } },
      POLL,
    );
    expect(activityMonitor.getAll()['t1']!.error).toEqual({
      type: 'supervisor',
      message: 'exited',
    });
  });

  it('still drives busy for a listing-only task that has no hooks', () => {
    activityMonitor.applySupervisor('t2', { state: 'idle' }, POLL);
    activityMonitor.applySupervisor('t2', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t2']!.state).toBe('busy');
  });

  it('hooks clear the supervisor detail when they move the state', () => {
    activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
    activityMonitor.setBusy('t1');
    expect(activityMonitor.getAll()['t1']!.detail).toBeUndefined();
  });

  it('a recent reconcile keeps the safety valve from forcing idle', () => {
    activityMonitor.start();
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    vi.advanceTimersByTime(4 * 60_000);
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    vi.advanceTimersByTime(2 * 60_000);
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
    vi.advanceTimersByTime(5 * 60_000);
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
  });
});

describe('ActivityMonitor — Escape interrupt (setInterrupted)', () => {
  const POLL = 15_000;

  it('brings a running task back to idle and clears the tool', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setToolStart('t1', 'Bash', { command: 'sleep 100' });
    activityMonitor.setInterrupted('t1');
    const info = activityMonitor.getAll()['t1']!;
    expect(info.state).toBe('idle');
    expect(info.tool).toBeUndefined();
  });

  it('also cancels a pending permission prompt', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setWaitingForPermission('t1');
    activityMonitor.setInterrupted('t1');
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
  });

  // Live (2.1.332): Ctrl+C leaves a permission prompt up; the task
  // went green for 1.2 s until the listing said waiting again.
  it('Ctrl+C leaves a pending prompt waiting', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setWaitingForPermission('t1');
    activityMonitor.setInterrupted('t1', 'ctrl-c');
    expect(activityMonitor.getAll()['t1']!.state).toBe('waiting');
  });

  it('is a no-op while idle — Escape there just closes menus', () => {
    activityMonitor.register('t1', 1);
    broadcast.mockClear();
    activityMonitor.setInterrupted('t1');
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('does not touch stopped or errored tasks', () => {
    activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
    activityMonitor.setInterrupted('t1');
    expect(activityMonitor.getAll()['t1']!.state).toBe('stopped');
  });

  // The supervisor's `status` goes stale (a `done` job has reported `busy`
  // for hours), so the keystroke must keep hook precedence: a listing that
  // still says busy right after the interrupt is ignored for one poll.
  it('keeps precedence over a stale busy from the supervisor for one poll', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setInterrupted('t1');
    activityMonitor.applySupervisor('t1', { state: 'busy' }, POLL);
    expect(activityMonitor.getAll()['t1']!.state).toBe('idle');
  });

  it('lets the next hook re-establish busy as usual', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setInterrupted('t1');
    activityMonitor.setToolStart('t1', 'Read', { file_path: '/x' });
    expect(activityMonitor.getAll()['t1']!.state).toBe('busy');
  });

  // The user stopped it: the renderer counts that end as seen (green), not
  // as a finished turn to flag (blue) or chime for.
  it('marks the idle it leaves as interrupted, until the next turn starts', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setInterrupted('t1');
    expect(activityMonitor.getAll()['t1']!.interrupted).toBe(true);
    activityMonitor.setBusy('t1');
    expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    activityMonitor.setIdle('t1');
    expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
  });

  it('a turn that ends on its own is not interrupted', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setIdle('t1');
    expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
  });
});

// The hook orders below are Claude Code 2.1.353's, recorded live: each
// prompt's PermissionRequest comes ~30 ms after its own PreToolUse.
describe('ActivityMonitor — a permission prompt answered', () => {
  const touch = { toolName: 'Bash', toolInput: { command: 'touch denied-file.txt' } };
  const read = { toolName: 'Read', toolInput: { file_path: '/docs/hooks.md', limit: 5 } };
  const sleep = { toolName: 'Bash', toolInput: { command: 'sleep 8 && echo slow-readonly' } };
  const subTouch = {
    toolName: 'Bash',
    toolInput: { command: 'touch from-subagent.txt' },
    agentId: 'a1',
  };
  const info = () => activityMonitor.getAll()['t1']!;

  /** The session's turn reaches `call`'s prompt; `answersReported`: its hooks report the answer. */
  function prompt(
    call: { toolName: string; toolInput: Record<string, unknown> },
    answersReported = true,
  ): void {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.setToolStart('t1', call.toolName, call.toolInput);
    activityMonitor.openPermissionPrompt('t1', call, { answersReported });
  }

  // No, and Esc alike: an Interrupt ~20 ms later, and no Stop ever.
  it('No ends the turn on its Interrupt: idle, as the person stopped it', () => {
    prompt(touch);
    activityMonitor.interruptTurn('t1', { byUser: true, denied: true });
    expect(info()).toEqual({ state: 'idle', interrupted: true });
  });

  it('an interrupt nobody typed (another session, the system) ends the turn as a finished one', () => {
    prompt(touch);
    activityMonitor.interruptTurn('t1', { byUser: false, denied: false });
    expect(info()).toEqual({ state: 'idle' });
  });

  it('an Interrupt after the Esc watch already ended the turn changes nothing', () => {
    prompt(touch);
    activityMonitor.setInterrupted('t1');
    broadcast.mockClear();
    activityMonitor.interruptTurn('t1', { byUser: true, denied: true });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('a late Interrupt of the turn before leaves the next turn running, whose own ends it', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1', { turn: 'A' });
    activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
    activityMonitor.setInterrupted('t1');
    activityMonitor.setBusy('t1', { turn: 'B' });
    activityMonitor.interruptTurn('t1', { byUser: true, denied: false, turn: 'A' });
    expect(info()).toEqual({ state: 'busy' });
    activityMonitor.interruptTurn('t1', { byUser: true, denied: false, turn: 'B' });
    expect(info()).toEqual({ state: 'idle', interrupted: true });
  });

  it.each([
    ['its Stop', () => activityMonitor.endTurn('t1')],
    ['an interrupt', () => activityMonitor.setInterrupted('t1')],
    ['the session going idle', () => activityMonitor.setIdle('t1')],
  ])("an Interrupt ends a turn whose prompt's hook was lost, after one ended by %s", (_, end) => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1', { turn: 'A' });
    end();
    activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
    activityMonitor.interruptTurn('t1', { byUser: true, denied: false, turn: 'B' });
    expect(info()).toEqual({ state: 'idle', interrupted: true });
  });

  // 2.1.354: Esc as a turn ends fires its Stop, then an Interrupt 20 ms later.
  // This covers an Esc Dash didn't see, typed in another client: one in Dash's
  // own pane came 60 ms before the Stop, and has marked the turn by then.
  describe('an Interrupt right after its own turn stopped', () => {
    const interrupt = () =>
      activityMonitor.interruptTurn('t1', { byUser: true, denied: false, turn: 'A' });

    beforeEach(() => {
      activityMonitor.register('t1', 1);
      activityMonitor.setBusy('t1', { turn: 'A' });
    });

    it('leaves the turn a finished one', () => {
      activityMonitor.endTurn('t1', [], 'A');
      vi.advanceTimersByTime(20);
      interrupt();
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(info()).toEqual({ state: 'idle' });
    });

    it("leaves a subagent's prompt waiting", () => {
      activityMonitor.subagentStart('t1', 'a1');
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
      activityMonitor.endTurn('t1', ['a1'], 'A');
      interrupt();
      expect(info().state).toBe('waiting');
    });

    it('still ends a turn that went on after its Stop', () => {
      activityMonitor.endTurn('t1', [], 'A');
      activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
      interrupt();
      expect(info()).toEqual({ state: 'idle', interrupted: true });
    });

    // The rest are composed from the code and the hooks' fields, not recorded.
    it('leaves a turn that went on after one Stop to its second a finished one', () => {
      activityMonitor.endTurn('t1', [], 'A');
      activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
      activityMonitor.setToolEnd('t1', sleep);
      activityMonitor.endTurn('t1', [], 'A');
      interrupt();
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(info()).toEqual({ state: 'idle' });
    });

    it("ends a turn that a compaction's reset came in the middle of", () => {
      activityMonitor.endTurn('t1');
      interrupt();
      expect(info()).toEqual({ state: 'idle', interrupted: true });
    });

    it("moves a dismissed question, asked by a turn that went on after its Stop, to the subagent's prompt behind it", () => {
      const reported = { answersReported: true, interruptsReported: true };
      const question = { toolName: 'AskUserQuestion', toolInput: { questions: [] } };
      activityMonitor.subagentStart('t1', 'a1');
      activityMonitor.endTurn('t1', ['a1'], 'A');
      activityMonitor.setWaitingForPermission('t1', question);
      activityMonitor.openPermissionPrompt('t1', question, reported);
      activityMonitor.openPermissionPrompt('t1', subTouch, reported);
      activityMonitor.setInterrupted('t1');
      activityMonitor.interruptTurn('t1', { byUser: true, denied: true, turn: 'A' });
      expect(info()).toMatchObject({
        state: 'waiting',
        tool: { input: subTouch.toolInput.command },
      });
      activityMonitor.setToolEnd('t1', subTouch);
      expect(info().state).toBe('busy');
    });
  });

  // No with feedback: PostToolBatch at once, and the turn goes on to Stop.
  it('No with feedback lifts the wait on its PostToolBatch and the turn goes on', () => {
    prompt(touch);
    activityMonitor.endToolBatch('t1');
    expect(info()).toEqual({ state: 'busy' });
    activityMonitor.endTurn('t1');
    vi.advanceTimersByTime(TURN_SETTLE_MS);
    expect(info()).toEqual({ state: 'idle' });
  });

  // Yes: nothing fires at the approval; the call's own PostToolUse at its end.
  it("Yes holds the wait until the approved call's own end, then the work goes on", () => {
    prompt(touch);
    expect(info().state).toBe('waiting');
    activityMonitor.setToolEnd('t1', touch);
    expect(info()).toEqual({ state: 'busy' });
  });

  // c5: a concurrent call's PreToolUse ~90 ms after the PermissionRequest.
  it("a parallel call's start leaves the task waiting on the prompt", () => {
    prompt(read);
    activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'Read' } });
  });

  // c4/c5: the other call's PostToolUse 8 s into the prompt.
  it("a parallel call's end leaves the wait and its label", () => {
    prompt(read);
    activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
    activityMonitor.setToolEnd('t1', sleep);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'Read' } });
    activityMonitor.setToolEnd('t1', read);
    expect(info()).toEqual({ state: 'busy' });
  });

  it('a call ending with the same tool but other input is not the prompted one', () => {
    prompt(touch);
    activityMonitor.setToolEnd('t1', { toolName: 'Bash', toolInput: { command: 'ls' } });
    expect(info().state).toBe('waiting');
  });

  it('two prompts up hold the wait until both are answered', () => {
    prompt(read);
    activityMonitor.openPermissionPrompt('t1', touch, { answersReported: true });
    activityMonitor.setToolEnd('t1', touch);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'Read' } });
    activityMonitor.setToolEnd('t1', read);
    expect(info().state).toBe('busy');
  });

  it('the batch ending answers every prompt of it', () => {
    prompt(read);
    activityMonitor.openPermissionPrompt('t1', touch, { answersReported: true });
    activityMonitor.endToolBatch('t1');
    expect(info()).toEqual({ state: 'busy' });
  });

  it("a subagent's batch ending leaves the main turn's prompt up", () => {
    prompt(touch);
    activityMonitor.endToolBatch('t1', 'a1');
    expect(info().state).toBe('waiting');
  });

  it("a subagent's prompt is answered by its own call's end, not the main turn's", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openPermissionPrompt(
      't1',
      { ...touch, agentId: 'a1' },
      { answersReported: true },
    );
    activityMonitor.setToolEnd('t1', touch);
    expect(info().state).toBe('waiting');
    activityMonitor.setToolEnd('t1', { ...touch, agentId: 'a1' });
    expect(info().state).toBe('busy');
  });

  // 2.1.354: the subagent's prompt, queued behind the main turn's, shows once
  // that one is denied and stays up; no hook says so.
  describe("the main turn's prompt denied with a subagent's behind it", () => {
    beforeEach(() => {
      prompt(touch);
      activityMonitor.subagentStart('t1', 'a1');
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
    });

    it.each([
      ['its Interrupt', () => activityMonitor.interruptTurn('t1', { byUser: true, denied: true })],
      ['the Esc watch, with no Interrupt hook', () => activityMonitor.setInterrupted('t1')],
    ])("%s leaves the task waiting on the subagent's, whose end lifts it", (_, deny) => {
      deny();
      expect(info()).toMatchObject({
        state: 'waiting',
        tool: { input: subTouch.toolInput.command },
      });
      activityMonitor.setToolEnd('t1', subTouch);
      expect(info()).toEqual({
        state: 'busy',
        tool: { toolName: 'Agent', label: '1 subagent running' },
      });
    });
  });

  // No hook says a prompt was approved: its call's end is the next one.
  describe("a subagent's approved call still running", () => {
    beforeEach(() => {
      activityMonitor.register('t1', 1);
      activityMonitor.setBusy('t1');
      activityMonitor.subagentStart('t1', 'a1');
      activityMonitor.openPermissionPrompt(
        't1',
        { ...sleep, agentId: 'a1' },
        { answersReported: true },
      );
    });

    it.each([
      ['its Interrupt', () => activityMonitor.interruptTurn('t1', { byUser: true, denied: true })],
      ['the Esc watch, with no Interrupt hook', () => activityMonitor.setInterrupted('t1')],
    ])("leaves nothing to wait on once the main turn's later prompt is denied (%s)", (_, deny) => {
      activityMonitor.setToolStart('t1', touch.toolName, touch.toolInput);
      activityMonitor.openPermissionPrompt('t1', touch, { answersReported: true });
      deny();
      expect(info()).toEqual({
        state: 'busy',
        tool: { toolName: 'Agent', label: '1 subagent running' },
      });
    });

    it.each([
      ['its Interrupt', () => activityMonitor.interruptTurn('t1', { byUser: true, denied: false })],
      ['the Esc watch, with no Interrupt hook', () => activityMonitor.setInterrupted('t1')],
    ])("leaves nothing to wait on once Esc stops the main turn's running call (%s)", (_, stop) => {
      stop();
      expect(info()).toEqual({
        state: 'busy',
        tool: { toolName: 'Agent', label: '1 subagent running' },
      });
      activityMonitor.subagentStop('t1', 'a1');
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(info()).toEqual({ state: 'idle', interrupted: true });
    });
  });

  // 2.1.354: that agent's PostToolBatch 20-70 ms later, and no Interrupt.
  describe("Esc at a subagent's prompt", () => {
    const reported = { answersReported: true, interruptsReported: true };

    beforeEach(() => {
      activityMonitor.register('t1', 1);
      activityMonitor.setBusy('t1');
      activityMonitor.subagentStart('t1', 'a1');
    });

    function promptMain(): void {
      activityMonitor.setToolStart('t1', touch.toolName, touch.toolInput);
      activityMonitor.openPermissionPrompt('t1', touch, reported);
    }

    function finish(): void {
      activityMonitor.subagentStop('t1', 'a1');
      activityMonitor.endTurn('t1');
      vi.advanceTimersByTime(TURN_SETTLE_MS);
    }

    it('leaves the main turn running, which ends as a finished one', () => {
      activityMonitor.openPermissionPrompt('t1', subTouch, reported);
      activityMonitor.setInterrupted('t1');
      expect(info()).toEqual({ state: 'busy' });
      activityMonitor.endToolBatch('t1', 'a1');
      expect(info()).toEqual({ state: 'busy' });
      finish();
      expect(info()).toEqual({ state: 'idle' });
    });

    it("leaves the main turn's approved call running behind it", () => {
      promptMain();
      activityMonitor.openPermissionPrompt('t1', subTouch, reported);
      activityMonitor.setInterrupted('t1');
      activityMonitor.endToolBatch('t1', 'a1');
      // No hook said the main turn's prompt was approved, so its call still
      // holds the wait until it ends.
      expect(info()).toMatchObject({ state: 'waiting', tool: { input: touch.toolInput.command } });
      activityMonitor.setToolEnd('t1', touch);
      expect(info()).toEqual({ state: 'busy' });
      finish();
      expect(info()).toEqual({ state: 'idle' });
    });

    it("leaves a deny of the main turn's prompt, behind an approved call, to its Interrupt", () => {
      activityMonitor.openPermissionPrompt('t1', subTouch, reported);
      promptMain();
      activityMonitor.setInterrupted('t1');
      activityMonitor.interruptTurn('t1', { byUser: true, denied: true });
      expect(info()).toEqual({
        state: 'busy',
        tool: { toolName: 'Agent', label: '1 subagent running' },
      });
    });

    // The denied call's batch may run another for long, so its end comes late.
    it("shows the main turn's prompt at once, which a second Esc then denies", () => {
      activityMonitor.openPermissionPrompt('t1', subTouch, reported);
      promptMain();
      activityMonitor.setInterrupted('t1');
      expect(info()).toMatchObject({ state: 'waiting', tool: { input: touch.toolInput.command } });
      activityMonitor.setInterrupted('t1');
      expect(info()).toEqual({
        state: 'busy',
        tool: { toolName: 'Agent', label: '1 subagent running' },
      });
    });
  });

  // 2.1.354: a background subagent's prompt outlives the main turn's Stop.
  it("the main turn's Stop leaves a subagent's prompt waiting under its label", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
    activityMonitor.endTurn('t1', ['a1']);
    expect(info()).toMatchObject({ state: 'waiting', tool: { input: subTouch.toolInput.command } });
    activityMonitor.endToolBatch('t1', 'a1');
    expect(info()).toEqual({
      state: 'busy',
      tool: { toolName: 'Agent', label: '1 subagent running' },
    });
  });

  it("a compaction leaves a subagent's prompt waiting under its label", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
    activityMonitor.setCompacting('t1', true);
    expect(info()).toMatchObject({ state: 'waiting', tool: { input: subTouch.toolInput.command } });
  });

  // 2.1.354: a finished or stopped subagent's report is a UserPromptSubmit, of
  // a new turn once the main turn is over, of the running one before that.
  describe('a turn starting while a prompt is up', () => {
    beforeEach(() => {
      activityMonitor.register('t1', 1);
      activityMonitor.setBusy('t1', { turn: 'A' });
      activityMonitor.subagentStart('t1', 'a1');
      activityMonitor.subagentStart('t1', 'a2');
    });

    it("another subagent's report leaves the task waiting on a subagent's, whose end lifts it", () => {
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      activityMonitor.subagentStop('t1', 'a2', ['a1', 'a2']);
      activityMonitor.setBusy('t1', { selfStarted: true, turn: 'B', reported: ['a2'] });
      expect(info()).toMatchObject({
        state: 'waiting',
        tool: { input: subTouch.toolInput.command },
      });
      activityMonitor.setToolEnd('t1', subTouch);
      expect(info()).toEqual({ state: 'busy' });
    });

    // Its Stop came 10 ms before the subagent's PermissionRequest.
    it("a stopped subagent's own report ends its prompt and its label, with the main turn over", () => {
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
      activityMonitor.setBusy('t1', { selfStarted: true, turn: 'B', reported: ['a1'] });
      expect(info()).toEqual({ state: 'busy' });
    });

    it("a stopped subagent's own report ends its prompt and its label, delivered mid-turn", () => {
      activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
      activityMonitor.setToolEnd('t1', sleep);
      activityMonitor.endToolBatch('t1');
      activityMonitor.setBusy('t1', { selfStarted: true, turn: 'A', reported: [] });
      expect(info().state).toBe('waiting');
      activityMonitor.setBusy('t1', { selfStarted: true, turn: 'A', reported: ['a1'] });
      expect(info()).toEqual({ state: 'busy' });
    });

    it("a report ends the main turn's own prompt, whose calls are over by then", () => {
      activityMonitor.openPermissionPrompt('t1', touch, { answersReported: true });
      activityMonitor.setBusy('t1', { selfStarted: true, turn: 'B', reported: ['a2'] });
      expect(info()).toEqual({ state: 'busy' });
    });

    // A dialog takes the keyboard, so none is up: the prompts were approved and
    // their calls run on, which no hook says.
    it("a message sent mid-turn beside the main turn's approved call lifts the wait", () => {
      activityMonitor.setToolStart('t1', touch.toolName, touch.toolInput);
      activityMonitor.openPermissionPrompt('t1', touch, { answersReported: true });
      activityMonitor.setBusy('t1', { turn: 'A' });
      expect(info().state).toBe('busy');
    });

    it("a message sent after the main turn, beside a subagent's approved call, lifts the wait", () => {
      activityMonitor.openPermissionPrompt('t1', subTouch, { answersReported: true });
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      activityMonitor.setBusy('t1', { turn: 'B' });
      expect(info().state).toBe('busy');
    });
  });

  // A Claude Code without PostToolBatch couldn't report a deny with feedback.
  describe('on a session whose hooks do not report the answer', () => {
    it("a parallel call's start lifts the wait, as before", () => {
      prompt(read, false);
      activityMonitor.setToolStart('t1', sleep.toolName, sleep.toolInput);
      expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'Bash' } });
    });

    it("the approved call's end clears the label and keeps the wait", () => {
      prompt(touch, false);
      activityMonitor.setToolEnd('t1', touch);
      expect(info()).toEqual({ state: 'waiting' });
    });
  });
});

// Claude Code 2.1.354's orders, recorded live: a question asks through a
// PermissionRequest of its own, and its end adds `answers` and `annotations`
// to its input; an elicitation names only its MCP server, which the server's
// calls name as `mcp_server`.
describe('ActivityMonitor — a question or an elicitation beside a permission prompt', () => {
  const question = {
    toolName: 'AskUserQuestion',
    toolInput: { questions: [{ question: 'Which colour?', options: [{ label: 'Red' }] }] },
  };
  const answered = {
    ...question,
    toolInput: { ...question.toolInput, answers: { 'Which colour?': 'Red' }, annotations: {} },
  };
  const read = { toolName: 'Read', toolInput: { file_path: '/docs/hooks.md', limit: 5 } };
  const ask = { toolName: 'mcp__probe__ask', toolInput: {}, mcpServer: 'probe' };
  const probe = { server: 'probe' };
  const reported = { answersReported: true };
  const interruptible = { answersReported: true, interruptsReported: true };
  const info = () => activityMonitor.getAll()['t1']!;

  beforeEach(() => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
  });

  function askQuestion(): void {
    activityMonitor.setWaitingForPermission('t1', question);
    activityMonitor.openPermissionPrompt('t1', question, reported);
  }

  function promptRead(): void {
    activityMonitor.setToolStart('t1', read.toolName, read.toolInput);
    activityMonitor.openPermissionPrompt('t1', read, reported);
  }

  function startAsk(): void {
    activityMonitor.setToolStart('t1', ask.toolName, ask.toolInput);
  }

  it('the answer lifts a question alone and takes its label with it', () => {
    askQuestion();
    activityMonitor.answerQuestion('t1', answered);
    expect(info()).toEqual({ state: 'busy' });
  });

  it("a question answered while another call's prompt is still up waits on that prompt", () => {
    askQuestion();
    promptRead();
    activityMonitor.answerQuestion('t1', answered);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'Read' } });
    activityMonitor.setToolEnd('t1', read);
    expect(info()).toEqual({ state: 'busy' });
  });

  it('a prompt answered while the question is still up waits on the question', () => {
    promptRead();
    askQuestion();
    activityMonitor.setToolEnd('t1', read);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'AskUserQuestion' } });
    activityMonitor.answerQuestion('t1', answered);
    expect(info()).toEqual({ state: 'busy' });
  });

  it("a question's answer on a session whose hooks do not report answers lifts the wait and its label", () => {
    activityMonitor.setWaitingForPermission('t1', question);
    activityMonitor.openPermissionPrompt('t1', question, { answersReported: false });
    activityMonitor.answerQuestion('t1', answered);
    expect(info()).toEqual({ state: 'busy' });
  });

  it('a question answered after the listing read the task idle starts the work again, unlabelled', () => {
    askQuestion();
    activityMonitor.applySupervisor('t1', { state: 'idle' }, 15_000);
    vi.advanceTimersByTime(WAIT_LISTING_GRACE_MS);
    activityMonitor.applySupervisor('t1', { state: 'idle' }, 15_000);
    expect(info().state).toBe('idle');
    activityMonitor.answerQuestion('t1', answered);
    expect(info()).toEqual({ state: 'busy' });
  });

  it("an end whose input holds the prompted call's and more is another call's", () => {
    const narrow = { toolName: 'Read', toolInput: { file_path: '/docs/hooks.md' } };
    activityMonitor.openPermissionPrompt('t1', narrow, reported);
    activityMonitor.openPermissionPrompt('t1', read, reported);
    activityMonitor.setToolEnd('t1', read);
    expect(info().state).toBe('waiting');
    activityMonitor.setToolEnd('t1', narrow);
    expect(info()).toEqual({ state: 'busy' });
  });

  it("an elicitation's result lifts it and its MCP call runs on under its label", () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.answerElicitation('t1', probe);
    expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'mcp__probe__ask' } });
  });

  // An MCP call that isn't allow-listed: Pre, PermissionRequest, Yes (no
  // hook), Elicitation, ElicitationResult, then the call's own end.
  it("an elicitation from an approved MCP call's server ends that call's prompt, so its answer lifts the wait", () => {
    startAsk();
    activityMonitor.openPermissionPrompt('t1', ask, reported);
    activityMonitor.openElicitation('t1', probe, reported);
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'mcp__probe__ask' } });
    activityMonitor.answerElicitation('t1', probe);
    expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'mcp__probe__ask' } });
  });

  // Read first: the MCP call's PreToolUse lands before the Read's
  // PermissionRequest, the Elicitation after it.
  it('a prompt answered while an elicitation is still up waits on the elicitation, under its label', () => {
    activityMonitor.setToolStart('t1', read.toolName, read.toolInput);
    startAsk();
    activityMonitor.openPermissionPrompt('t1', read, reported);
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setToolEnd('t1', read);
    expect(info()).toMatchObject({ state: 'waiting', tool: { label: 'probe' } });
    activityMonitor.answerElicitation('t1', probe);
    expect(info()).toMatchObject({ state: 'busy', tool: { label: 'probe' } });
  });

  it("an elicitation answered while a later call's prompt is still up waits on that prompt", () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    promptRead();
    expect(info().state).toBe('waiting');
    activityMonitor.answerElicitation('t1', probe);
    activityMonitor.resumeFromWait('t1', 'probe');
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'Read' } });
    activityMonitor.setToolEnd('t1', read);
    expect(info().state).toBe('busy');
  });

  // Esc cancels it: ElicitationResult, the notification, the call's own end
  // and its batch's within 100 ms, then the turn's Stop; no Interrupt.
  it('Esc at an elicitation cancels it and the turn goes on to finish', () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setInterrupted('t1');
    activityMonitor.answerElicitation('t1', probe);
    expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'mcp__probe__ask' } });
    activityMonitor.resumeFromWait('t1', 'probe');
    activityMonitor.setToolEnd('t1', ask);
    activityMonitor.endToolBatch('t1');
    expect(info()).toEqual({ state: 'busy' });
    activityMonitor.endTurn('t1', []);
    vi.advanceTimersByTime(TURN_SETTLE_MS);
    expect(info()).toEqual({ state: 'idle' });
  });

  it("Esc at one of a server's two elicitations leaves the other waiting", () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setInterrupted('t1');
    activityMonitor.answerElicitation('t1', probe);
    expect(info().state).toBe('waiting');
    activityMonitor.answerElicitation('t1', probe);
    expect(info().state).toBe('busy');
  });

  it("Esc at a subagent's elicitation, the main turn over, leaves the subagent running", () => {
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openElicitation('t1', { ...probe, agentId: 'a1' }, reported);
    activityMonitor.endTurn('t1', ['a1']);
    activityMonitor.setInterrupted('t1');
    activityMonitor.answerElicitation('t1', { ...probe, agentId: 'a1' });
    expect(info()).toEqual({
      state: 'busy',
      tool: { toolName: 'Agent', label: '1 subagent running' },
    });
  });

  it("Esc at a subagent's permission prompt with an elicitation behind it drops the denied one at once", () => {
    const denied = { toolName: 'Bash', toolInput: { command: 'rm build' }, agentId: 'a1' };
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openPermissionPrompt('t1', denied, interruptible);
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setInterrupted('t1');
    expect(info()).toMatchObject({ state: 'waiting', tool: { label: 'probe' } });
    activityMonitor.answerElicitation('t1', probe);
    expect(info().state).toBe('busy');
  });

  it("Esc at the main turn's prompt with an elicitation behind it ends the turn at once where no Interrupt would", () => {
    activityMonitor.openPermissionPrompt('t1', read, reported);
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setInterrupted('t1');
    expect(info()).toEqual({ state: 'idle', interrupted: true });
  });

  it("Esc at the main turn's prompt with a subagent's question behind it keeps waiting on the question", () => {
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openPermissionPrompt('t1', read, interruptible);
    activityMonitor.openPermissionPrompt('t1', { ...question, agentId: 'a1' }, interruptible);
    activityMonitor.setInterrupted('t1');
    activityMonitor.interruptTurn('t1', { byUser: true, denied: true });
    expect(info()).toMatchObject({ state: 'waiting', tool: { toolName: 'AskUserQuestion' } });
  });

  it("the notification alone, a subagent's elicitation's result lost, leaves the subagent running", () => {
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.openElicitation('t1', { ...probe, agentId: 'a1' }, reported);
    activityMonitor.endTurn('t1', ['a1']);
    activityMonitor.resumeFromWait('t1', 'probe');
    expect(info()).toEqual({
      state: 'busy',
      tool: { toolName: 'Agent', label: '1 subagent running' },
    });
  });

  // The Read may be approved and still running, which no hook says.
  it('Esc with an elicitation behind a prompt leaves both to their own hooks', () => {
    activityMonitor.setToolStart('t1', read.toolName, read.toolInput);
    startAsk();
    activityMonitor.openPermissionPrompt('t1', read, interruptible);
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setInterrupted('t1');
    expect(info().state).toBe('waiting');
    activityMonitor.answerElicitation('t1', probe);
    activityMonitor.setToolEnd('t1', read);
    expect(info().state).toBe('busy');
  });

  it('the answered notification naming the server ends its elicitation when the result was lost', () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.resumeFromWait('t1', 'other');
    expect(info().state).toBe('waiting');
    activityMonitor.resumeFromWait('t1', 'probe');
    expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'mcp__probe__ask' } });
  });

  // A job on settings whose PermissionRequest reports answers and whose
  // Elicitation doesn't, through a-mcp-prompt's sequence.
  it("an elicitation that doesn't report its answer still ends its approved call's prompt", () => {
    startAsk();
    activityMonitor.openPermissionPrompt('t1', ask, reported);
    activityMonitor.openElicitation('t1', probe, { answersReported: false });
    expect(info().state).toBe('waiting');
    activityMonitor.answerElicitation('t1', probe);
    expect(info().state).toBe('busy');
  });

  it("an MCP call's end ends its server's elicitation whose result went missing", () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, reported);
    activityMonitor.setToolEnd('t1', ask);
    expect(info()).toEqual({ state: 'busy' });
  });

  it('on a session whose hooks do not report answers, an elicitation waits as before', () => {
    startAsk();
    activityMonitor.openElicitation('t1', probe, { answersReported: false });
    activityMonitor.setToolStart('t1', read.toolName, read.toolInput);
    expect(info()).toMatchObject({ state: 'busy', tool: { toolName: 'Read' } });
  });
});

describe('ActivityMonitor — background subagents', () => {
  const POLL = 15_000;
  const state = () => activityMonitor.getAll()['t1']!.state;

  /** A turn that launched two background subagents. */
  function launched(): void {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    activityMonitor.subagentStart('t1', 'a1');
    activityMonitor.subagentStart('t1', 'a2');
  }

  it('stays working when the main turn ends while subagents run', () => {
    launched();
    expect(activityMonitor.endTurn('t1', ['a1', 'a2'])).toBe(false);
    vi.advanceTimersByTime(TURN_SETTLE_MS * 2);
    expect(state()).toBe('busy');
    expect(activityMonitor.getAll()['t1']!.tool?.label).toBe('2 subagents running');
  });

  it('goes idle once the last subagent stops and Claude does not take a turn', () => {
    launched();
    activityMonitor.endTurn('t1', ['a1', 'a2']);
    activityMonitor.subagentStop('t1', 'a1');
    activityMonitor.subagentStop('t1', 'a2');
    expect(state()).toBe('busy');
    vi.advanceTimersByTime(TURN_SETTLE_MS);
    expect(state()).toBe('idle');
  });

  it("holds through the turn a subagent's report starts, without an idle flash", () => {
    launched();
    activityMonitor.endTurn('t1', ['a1', 'a2']);
    activityMonitor.subagentStop('t1', 'a1', ['a1', 'a2']);
    activityMonitor.subagentStop('t1', 'a2', ['a2']);
    broadcast.mockClear();
    vi.advanceTimersByTime(40);
    activityMonitor.setBusy('t1', { selfStarted: true });
    vi.advanceTimersByTime(TURN_SETTLE_MS * 2);
    const sent = broadcast.mock.calls.map(
      (c) => (c[1] as Record<string, { state: string }>)['t1']!.state,
    );
    expect(sent).not.toContain('idle');
    expect(activityMonitor.endTurn('t1', [])).toBe(true);
    vi.advanceTimersByTime(TURN_SETTLE_MS);
    expect(state()).toBe('idle');
  });

  it("takes the Stop hook's list of running subagents as the truth", () => {
    activityMonitor.register('t1', 1);
    activityMonitor.setBusy('t1');
    // Dash restarted mid-run: it never saw a1 start.
    activityMonitor.endTurn('t1', ['a1']);
    expect(state()).toBe('busy');
    // a SubagentStop lists itself as still running; the rest is the truth.
    activityMonitor.subagentStop('t1', 'a1', ['a1']);
    vi.advanceTimersByTime(TURN_SETTLE_MS);
    expect(state()).toBe('idle');
  });

  it('a subagent starting at rest (resumed) makes the task work', () => {
    activityMonitor.register('t1', 1);
    activityMonitor.subagentStart('t1', 'a1');
    expect(state()).toBe('busy');
  });

  describe('interrupts', () => {
    it('Esc mid-turn with subagents running stays working, then lands on seen idle', () => {
      launched();
      activityMonitor.setInterrupted('t1', 'escape');
      expect(state()).toBe('busy');
      activityMonitor.subagentStop('t1', 'a1');
      activityMonitor.subagentStop('t1', 'a2');
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(activityMonitor.getAll()['t1']).toEqual({ state: 'idle', interrupted: true });
    });

    it("keeps the interrupt through the reports' own turns; a typed prompt clears it", () => {
      launched();
      activityMonitor.setInterrupted('t1', 'ctrl-c');
      activityMonitor.subagentStop('t1', 'a1', ['a1', 'a2']);
      activityMonitor.setBusy('t1', { selfStarted: true });
      activityMonitor.endTurn('t1', ['a2']);
      activityMonitor.subagentStop('t1', 'a2', ['a2']);
      activityMonitor.setBusy('t1', { selfStarted: true });
      activityMonitor.endTurn('t1', []);
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBe(true);
      activityMonitor.setBusy('t1');
      activityMonitor.endTurn('t1', []);
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    });

    it('Ctrl+C at the prompt stops the background subagents (no hook follows): seen idle', () => {
      launched();
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      activityMonitor.setInterrupted('t1', 'ctrl-c');
      expect(activityMonitor.getAll()['t1']).toEqual({ state: 'idle', interrupted: true });
    });

    it('Esc at the prompt leaves running subagents alone', () => {
      launched();
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      activityMonitor.setInterrupted('t1', 'escape');
      expect(state()).toBe('busy');
      expect(activityMonitor.getAll()['t1']!.interrupted).toBeUndefined();
    });
  });

  describe('missed stop events', () => {
    it('the session ending clears them', () => {
      launched();
      activityMonitor.setIdle('t1');
      expect(state()).toBe('idle');
      activityMonitor.setBusy('t1');
      activityMonitor.endTurn('t1');
      vi.advanceTimersByTime(TURN_SETTLE_MS);
      expect(state()).toBe('idle');
    });

    it('the session going to sleep clears them', () => {
      launched();
      activityMonitor.applySupervisor('t1', { state: 'stopped', detail: 'Sleeping' }, POLL);
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(state()).toBe('idle');
    });

    it("the listing's idle can't end them while they talk, but can once they've gone quiet", () => {
      launched();
      activityMonitor.endTurn('t1', ['a1', 'a2']);
      vi.advanceTimersByTime(POLL + 1);
      activityMonitor.noteSubagentHook('t1');
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(state()).toBe('busy');
      vi.advanceTimersByTime(SUBAGENT_QUIET_MS + 1);
      activityMonitor.applySupervisor('t1', { state: 'idle' }, POLL);
      expect(state()).toBe('idle');
    });
  });
});

describe('activityEvents', () => {
  it('emits the full map on every change, also with no renderer attached', () => {
    (activityMonitor as unknown as { sender: null }).sender = null;
    const seen: Array<Record<string, { state: string }>> = [];
    const onChange = (all: Record<string, { state: string }>) => seen.push(all);
    activityEvents.on('change', onChange);
    try {
      activityMonitor.register('t1', 1);
      activityMonitor.setBusy('t1');
      activityMonitor.setBusy('t1'); // no change, no event
      expect(seen.map((all) => all['t1']?.state)).toEqual(['idle', 'busy']);
    } finally {
      activityEvents.off('change', onChange);
    }
  });
});
