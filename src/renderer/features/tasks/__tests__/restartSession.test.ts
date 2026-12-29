import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { ActivityState } from '@shared/activity';
import type { Task } from '@shared/types';
import '../sessionCommands';

/*
 * "Restart session" as the palette runs it (`task.restartSession`) and the
 * task menus call it: the same conversation in a fresh process, asked first
 * only while a turn runs. The confirm is the app's own, answered through its
 * queue as ConfirmHost would.
 */

const h = vi.hoisted(() => ({
  restartAgent: vi.fn((_taskId: string) => Promise.resolve()),
  toastFailure: vi.fn(),
  /** The task open in a terminal. */
  open: null as string | null,
}));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    restartAgent: h.restartAgent,
    has: (id: string) => id === h.open,
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), failure: h.toastFailure },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    projectId: 'p1',
    name: 'task 1',
    path: '/p1/t1',
    jobId: null,
    archivedAt: null,
    ...over,
  }) as Task;

async function setup(shown: Task, state?: ActivityState) {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  const { useRuntime } = await import('@renderer/state/runtime');
  const { confirmQueue } = await import('@renderer/platform');
  const { taskSessionCommands } = await import('../sessionCommands');
  useProjects.setState({ tasksByProject: { p1: [shown] }, activeTaskId: shown.id });
  useRuntime.setState({ taskActivity: state ? { [shown.id]: { state } } : {} });
  const command = taskSessionCommands.find((c) => c.id === 'task.restartSession')!;
  return {
    enabled: () => command.enabled!(),
    run: () => command.run!(),
    asked: () => confirmQueue.pending(),
    answer: (confirmed: boolean) => confirmQueue.pending()!.settle({ confirmed, checked: false }),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.restartAgent.mockClear();
  h.toastFailure.mockClear();
  h.open = null;
  installWindow(makeElectronApiMock());
});
afterEach(() => resetWindow());

describe('Restart session', () => {
  it('restarts an idle session at once, without asking', async () => {
    const c = await setup(task(), 'idle');
    expect(c.enabled()).toBe(true);
    c.run();
    await settle();
    expect(c.asked()).toBeNull();
    expect(h.restartAgent).toHaveBeenCalledWith('t1');
  });

  it('restarts a parked job, which would otherwise wake with its old settings', async () => {
    const c = await setup(task({ jobId: 'job-1' }), 'stopped');
    expect(c.enabled()).toBe(true);
    c.run();
    await settle();
    expect(h.restartAgent).toHaveBeenCalledWith('t1');
  });

  it.each<ActivityState>(['busy', 'waiting'])(
    'asks first mid-turn (%s), and restarts only on yes',
    async (state) => {
      const c = await setup(task(), state);
      c.run();
      await settle();
      expect(c.asked()?.confirmLabel).toBe('Restart session');
      c.answer(false);
      await settle();
      expect(h.restartAgent).not.toHaveBeenCalled();

      c.run();
      await settle();
      c.answer(true);
      await settle();
      expect(h.restartAgent).toHaveBeenCalledWith('t1');
    },
  );

  it('is inert with no session, and for an archived task', async () => {
    for (const c of [
      await setup(task(), 'stopped'),
      await setup(task(), undefined),
      await setup(task({ archivedAt: '2026-12-01' }), 'idle'),
    ]) {
      expect(c.enabled()).toBe(false);
    }
  });

  it('starts a session again in a terminal whose start failed, which names it', async () => {
    h.open = 't1';
    const c = await setup(task(), undefined);
    expect(c.enabled()).toBe(true);
    c.run();
    await settle();
    expect(h.restartAgent).toHaveBeenCalledWith('t1');
    expect((await setup(task({ archivedAt: '2026-12-01' }), undefined)).enabled()).toBe(false);
  });

  it('says so when the restart fails', async () => {
    h.restartAgent.mockRejectedValueOnce(new Error('no supervisor'));
    const c = await setup(task(), 'idle');
    c.run();
    await settle();
    expect(h.toastFailure).toHaveBeenCalledWith(
      'Failed to restart the session',
      expect.objectContaining({ message: 'no supervisor' }),
    );
  });
});
