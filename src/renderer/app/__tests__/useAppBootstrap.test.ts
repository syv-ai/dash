import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

/*
 * The app root's store wiring (P7.2 moves it to the runtime and git
 * modules): what each store is told, and when it is told again. The runtime
 * store's own subscriptions are not wired here any more: boot runs them
 * (`runtimeModule`, pinned in app/__tests__/boot.test.ts).
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  type P = { id: string; isGitRepo?: boolean };
  type T = { id: string; projectId: string; path: string };
  const log: string[] = [];
  const offInit = vi.fn(() => void log.push('runtime.off'));
  const runtime = {
    init: vi.fn(() => {
      log.push('runtime.init');
      return offInit;
    }),
    refreshTokenRollups: vi.fn(async () => void log.push('rollups')),
  };
  const git = {
    watchActiveTask: vi.fn((t: T | null) => void log.push(`watch:${t?.id ?? null}`)),
    stopWatch: vi.fn(() => void log.push('stopWatch')),
    detectPr: vi.fn((p: P | null, t: T | null, b: string | null) =>
      log.push(`detect:${p?.id ?? null}:${t?.id ?? null}:${b}`),
    ),
    stopPrDetect: vi.fn(() => void log.push('stopPrDetect')),
  };
  const projects = createStore(() => ({
    projects: [] as P[],
    tasksByProject: {} as Record<string, T[]>,
    activeProjectId: null as string | null,
    activeTaskId: null as string | null,
  }));
  const gitStore = createStore(() => ({ gitStatus: null as null | { branch: string }, ...git }));
  const runtimeStore = createStore(() => ({ ...runtime }));
  return {
    log,
    offInit,
    runtime,
    git,
    useProjects: harnessedStore(projects),
    useGit: harnessedStore(gitStore),
    useRuntime: harnessedStore(runtimeStore),
  };
});

vi.mock('@renderer/state/projects/projectsStore', () => {
  type S = ReturnType<typeof s.useProjects.getState>;
  const selectActiveProject = (st: S) => st.projects.find((p) => p.id === st.activeProjectId);
  const selectActiveTask = (st: S) =>
    Object.values(st.tasksByProject)
      .flat()
      .find((t) => t.id === st.activeTaskId);
  const selectProjectHasGit = (st: S, id: string | undefined) =>
    st.projects.find((p) => p.id === id)?.isGitRepo ?? true;
  return { useProjects: s.useProjects, selectActiveProject, selectActiveTask, selectProjectHasGit };
});
vi.mock('@renderer/features/git/gitStore', () => ({ useGit: s.useGit }));
vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));

const { useAppBootstrap } = await import('../useAppBootstrap');

const task = (id: string, projectId = 'p1') => ({ id, projectId, path: `/w/${id}` });

beforeEach(() => {
  s.log.length = 0;
  vi.clearAllMocks();
  s.useProjects.setState({
    projects: [{ id: 'p1', isGitRepo: true }],
    tasksByProject: { p1: [task('t1'), task('t2')] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  s.useGit.setState({ gitStatus: { branch: 'main' } });
});
afterEach(() => unmountAll());

describe('useAppBootstrap', () => {
  it('at mount: token rollups, the git watch and PR detection, in that order; no runtime init', () => {
    renderHook(() => useAppBootstrap());
    expect(s.log).toEqual(['rollups', 'watch:t1', 'detect:p1:t1:main']);
  });

  it('switching task re-wires the watch and the detection, stopping the old ones first', () => {
    renderHook(() => useAppBootstrap());
    s.log.length = 0;
    s.useProjects.setState({ activeTaskId: 't2' });
    expect(s.log).toEqual(['stopWatch', 'stopPrDetect', 'watch:t2', 'detect:p1:t2:main']);
  });

  it('a branch change re-runs only PR detection', () => {
    renderHook(() => useAppBootstrap());
    s.log.length = 0;
    s.useGit.setState({ gitStatus: { branch: 'feat' } });
    expect(s.log).toEqual(['stopPrDetect', 'detect:p1:t1:feat']);
  });

  it('a project list change refreshes the token rollups', () => {
    renderHook(() => useAppBootstrap());
    s.log.length = 0;
    s.useProjects.setState({ projects: [{ id: 'p1', isGitRepo: true }, { id: 'p2' }] });
    expect(s.log).toContain('rollups');
    expect(s.runtime.init).not.toHaveBeenCalled();
  });

  it("a plain folder's task gets no git watch", () => {
    s.useProjects.setState({ projects: [{ id: 'p1', isGitRepo: false }] });
    renderHook(() => useAppBootstrap());
    expect(s.git.watchActiveTask).toHaveBeenCalledWith(null);
  });

  it('with no active task, the watch is cleared and detection runs with nothing', () => {
    s.useProjects.setState({ activeTaskId: null });
    renderHook(() => useAppBootstrap());
    expect(s.log).toContain('watch:null');
    expect(s.log).toContain('detect:p1:null:main');
  });

  it('a store change that touches none of its inputs re-wires nothing', () => {
    renderHook(() => useAppBootstrap());
    s.log.length = 0;
    s.useProjects.setState({ tasksByProject: { p1: [task('t1'), task('t2'), task('t3')] } });
    expect(s.log).toEqual([]);
  });

  it('unmount tears every wiring down', () => {
    const h = renderHook(() => useAppBootstrap());
    s.log.length = 0;
    h.unmount();
    expect(s.log.sort()).toEqual(['stopPrDetect', 'stopWatch']);
  });
});
