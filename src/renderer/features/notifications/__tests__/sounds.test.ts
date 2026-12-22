import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateTaskOptions, Task } from '@shared/types';
import {
  installWindow,
  makeElectronApiMock,
  mockSnapshots,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
// Transforms the graph at collection, which no test's timeout bounds.
import '../sounds';

/* The sounds, as the runtime's activity pushes and a created task drive them. */

const s = vi.hoisted(() => ({ notification: vi.fn(), peon: vi.fn() }));
vi.mock('@renderer/platform/sounds', () => ({
  playNotificationSound: s.notification,
  playPeonSound: s.peon,
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const task = (id: string): Task =>
  ({ id, projectId: 'p1', name: id, branch: 'b', path: `/w/${id}`, archivedAt: null }) as Task;

let api: ReturnType<typeof makeElectronApiMock>;
let stop: () => void = () => {};

/** The runtime and the sounds started, in `voice`; the activity snapshot answers when `answer` is called. */
async function start(voice: string, held = false) {
  vi.resetModules();
  let answer: (activity: unknown) => void = () => {};
  if (held) {
    const empty = mockSnapshots();
    api['events:snapshot'].mockImplementation((channel) =>
      channel === 'pty:activity'
        ? new Promise((resolve) => (answer = (data) => resolve({ success: true, data })))
        : empty(channel),
    );
  }
  const platform = await import('@renderer/platform');
  const { runtimeModule } = await import('@renderer/state/runtime');
  const { useProjects } = await import('@renderer/state/projects');
  const { useSettings } = await import('@renderer/state/settings');
  const { playSounds } = await import('../sounds');
  useSettings.setState({ notificationSound: voice, setUnseenTaskIds: vi.fn() } as never);
  const stopRuntime = platform.runInit(runtimeModule.init);
  const stopSounds = playSounds();
  stop = () => {
    stopSounds();
    stopRuntime();
  };
  const push = (activity: Record<string, string>) =>
    platform.bus.emit(
      'pty:activity',
      Object.fromEntries(Object.entries(activity).map(([id, state]) => [id, { state }])) as never,
    );
  return { push, answer: (a: unknown) => answer(a), useProjects };
}

beforeEach(() => {
  vi.useFakeTimers();
  s.notification.mockClear();
  s.peon.mockClear();
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  resetWindow();
});

describe('playSounds', () => {
  it('a finished turn plays the chosen sound', async () => {
    const { push } = await start('default');
    push({ x: 'idle' });
    push({ x: 'busy' });
    vi.advanceTimersByTime(4000); // past the shortest turn that counts
    push({ x: 'idle' });
    expect(s.notification).toHaveBeenCalledWith('default');
    expect(s.peon).not.toHaveBeenCalled();
  });

  it('a supervisor stop mid-turn is no finished turn', async () => {
    const { push } = await start('default');
    push({ x: 'stopped' });
    push({ x: 'busy' });
    vi.advanceTimersByTime(4000);
    push({ x: 'stopped' });
    expect(s.notification).not.toHaveBeenCalled();
  });

  it('in peon mode, a submitted prompt says yes', async () => {
    const { push } = await start('peon');
    push({ x: 'idle' });
    push({ x: 'busy' });
    expect(s.peon).toHaveBeenCalledWith('yes');
  });

  // The snapshot is observed (so a turn under way still finishes) but never
  // handled as a push: a late answer must not sound a transition nobody saw.
  it('the first read of the activity plays nothing, but its turn still finishes', async () => {
    const { push, answer } = await start('peon', true);
    push({ x: 'idle' });
    answer({ x: { state: 'busy' } }); // idle → busy: a push would say yes
    await vi.runAllTimersAsync();
    expect(s.peon).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4000);
    push({ x: 'idle' });
    expect(s.notification).toHaveBeenCalledWith('peon');
  });

  it('in peon mode, a task made here says what', async () => {
    const { useProjects } = await start('peon');
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9'), session: 'deferred' },
    });
    api['task:list'].mockResolvedValue({ success: true, data: [task('t9')] });
    useProjects.setState({ activeProjectId: 'p1' });
    await useProjects.getState().createTask({ name: 'x' } as CreateTaskOptions);
    expect(s.peon).toHaveBeenCalledWith('what');
  });

  it('a task made in another voice plays nothing', async () => {
    const { useProjects } = await start('default');
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9'), session: 'deferred' },
    });
    useProjects.setState({ activeProjectId: 'p1' });
    await useProjects.getState().createTask({ name: 'x' } as CreateTaskOptions);
    expect(s.peon).not.toHaveBeenCalled();
  });
});
