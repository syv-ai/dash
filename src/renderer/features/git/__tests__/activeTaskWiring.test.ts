import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '@renderer/platform';

/*
 * The active task's git wiring, from boot: the git module's watch, what the
 * store is told and when it is told again. (The token rollups moved to the
 * runtime module, and PR detection to review's `prSync`, each pinned there.)
 */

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
  };
  const projects = createStore(() => ({
    projects: [] as P[],
    tasksByProject: {} as Record<string, T[]>,
    activeProjectId: null as string | null,
    activeTaskId: null as string | null,
  }));
  const gitStore = createStore(() => ({
    branchByTask: {} as Record<string, string | null>,
    ...git,
  }));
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
vi.mock('@renderer/features/git/gitStore', () => ({
  useGit: s.useGit,
  gitStatus: { watch: () => () => {} },
}));
vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));

const { gitModule } = await import('../module');

let stops: Array<() => void> = [];
function boot() {
  stops = [runInit(gitModule.init)];
  return {
    unmount: () =>
      stops
        .splice(0)
        .reverse()
        .forEach((stop) => stop()),
  };
}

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
  s.useGit.setState({ branchByTask: {} });
});
afterEach(() => stops.splice(0).forEach((stop) => stop()));
vi.stubGlobal('window', { electronAPI: { on: () => () => {} } });

describe('the active task’s git wiring', () => {
  it('at boot: the git watch', () => {
    boot();
    expect(s.log).toEqual(['watch:t1']);
  });

  it('switching task re-wires the watch, stopping the old one first', () => {
    boot();
    s.log.length = 0;
    s.useProjects.setState({ activeTaskId: 't2' });
    expect(s.log).toEqual(['stopWatch', 'watch:t2']);
  });

  it('a branch change re-wires nothing', () => {
    boot();
    s.log.length = 0;
    s.useGit.setState({ branchByTask: { t1: 'feat' } });
    expect(s.log).toEqual([]);
  });

  it("a plain folder's task gets no git watch", () => {
    s.useProjects.setState({ projects: [{ id: 'p1', isGitRepo: false }] });
    boot();
    expect(s.git.watchActiveTask).toHaveBeenCalledWith(null);
  });

  it('with no active task, the watch is cleared', () => {
    s.useProjects.setState({ activeTaskId: null });
    boot();
    expect(s.log).toEqual(['watch:null']);
  });

  it('a store change that touches none of its inputs re-wires nothing', () => {
    boot();
    s.log.length = 0;
    s.useProjects.setState({ tasksByProject: { p1: [task('t1'), task('t2'), task('t3')] } });
    expect(s.log).toEqual([]);
  });

  it('unmount tears every wiring down', () => {
    const h = boot();
    s.log.length = 0;
    h.unmount();
    expect(s.log).toEqual(['stopWatch']);
  });
});
