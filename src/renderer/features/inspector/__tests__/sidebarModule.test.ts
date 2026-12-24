/*
 * The task sidebar's boot module: the open task's views started over per
 * task, review mode's surface wired once for it (no component effect), the
 * asks to show memory or a PR, and a view whose reason went giving way to
 * Files. Replaces RightInspector's request effects and useReviewMode's
 * attach effect (#136–138).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrRef, RelevantPrs } from '@shared/pr';
import type { TabChoices } from '@shared/sidebarTabs';
import type { Project, Task } from '@shared/types';
import '../sidebarModule';

const ws = vi.hoisted(() => ({
  views: {} as Record<string, unknown>,
  currentView: vi.fn(),
  selectView: vi.fn(),
  showPr: vi.fn(async () => true),
}));
vi.mock('@renderer/features/editor/browser', () => ({
  editorWorkspace: {
    currentView: (key: string) => ws.views[key] ?? { kind: 'working', ref: 'HEAD' },
    selectView: (key: string, view: unknown) => {
      ws.views[key] = view;
      ws.selectView(key, view);
    },
    showPr: ws.showPr,
  },
}));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

const PR: PrRef = { provider: 'github', number: 7 } as PrRef;
const task = (id: string): Task =>
  ({ id, projectId: 'p1', name: id, branch: 'feat', path: `/wt/${id}` }) as Task;
const project = { id: 'p1', name: 'p1', path: '/p', isGitRepo: true } as Project;
const ok = (data: unknown) => Promise.resolve({ success: true, data });

let api: ReturnType<typeof makeElectronApiMock>;
/** A project's personal file, as main reads it. */
const readLocal = vi.fn((_path: string) => ok({}));
let stop: (() => void) | null = null;
const shell = { showNarrow: vi.fn() };

async function start() {
  vi.resetModules();
  const { useProjects } = await import('@renderer/state/projects');
  useProjects.setState({
    projects: [project],
    tasksByProject: { p1: [task('t1'), task('t2')] },
    activeProjectId: 'p1',
    activeTaskId: 't1',
  });
  const { useUi } = await import('@renderer/state/ui');
  const { useReviewModes, modeOf, taskRelevant } = await import('@renderer/features/review');
  const { taskSidebar, useTaskSidebar } = await import('../taskSidebar');
  const { sidebarModule } = await import('../sidebarModule');
  const { runInit } = await import('@renderer/platform');
  stop = runInit(sidebarModule(shell).init);
  /** Main settles a task's mode. */
  const settle = (taskId: string, mode: PrRef | null) => {
    const { ask, settle } = useReviewModes.getState();
    settle(taskId, mode, ask(taskId));
  };
  const view = () => useTaskSidebar.getState();
  /** The branch's relevant PRs, as the PR cache holds them. */
  const listed = (taskId: string, relevant: RelevantPrs) => taskRelevant.set(taskId, relevant);
  const { useSettings } = await import('@renderer/state/settings');
  const { projectSidebarTabs } = await import('@renderer/features/projects');
  /** The project's own choice of tabs, as its file holds it. */
  const projectTabs = (choices: TabChoices) => projectSidebarTabs.set('/p', choices);
  return {
    useProjects,
    useUi,
    useReviewModes,
    useSettings,
    modeOf,
    taskSidebar,
    view,
    settle,
    listed,
    projectTabs,
  };
}

beforeEach(() => {
  ws.views = {};
  vi.clearAllMocks();
  readLocal.mockImplementation(() => ok({}));
  api = makeElectronApiMock({ 'workspaceConfig:readLocal': readLocal });
  api['prReview:setMode'] = vi.fn(() =>
    ok(undefined),
  ) as unknown as (typeof api)['prReview:setMode'];
  installWindow(api);
});
afterEach(() => {
  stop?.();
  stop = null;
  resetWindow();
});

describe('the task sidebar module', () => {
  it("each task opening starts its views over, on Overview when it's in review mode", async () => {
    const { useProjects, taskSidebar, view, settle } = await start();
    expect(view()).toMatchObject({ taskId: 't1', view: 'files', agentPane: 'scratchpad' });
    taskSidebar.show('history');
    settle('t2', PR);
    useProjects.setState({ activeTaskId: 't2' });
    expect(view()).toMatchObject({ taskId: 't2', view: 'overview', lastTab: 'overview' });
  });

  it('each view keeps its search as the views change, and a task switch clears them', async () => {
    const { useProjects, taskSidebar, view } = await start();
    taskSidebar.setSearch('files', 'token');
    taskSidebar.setSearch('history', 'fix');
    taskSidebar.show('history');
    expect(view().search).toMatchObject({ files: 'token', history: 'fix' });
    useProjects.setState({ activeTaskId: 't2' });
    expect(view().search).toMatchObject({ files: '', history: '' });
  });

  it('a task opens with every search box empty', async () => {
    const { view } = await start();
    expect(view().search).toEqual({
      files: '',
      history: '',
      scratchpad: '',
      memory: '',
      issues: '',
      prs: '',
    });
  });

  it("review mode moves the open task's views without a component: entering shows Overview and the PR", async () => {
    const { useReviewModes, view, settle } = await start();
    settle('t1', null);
    useReviewModes.getState().setMode('t1', PR);
    expect(view().view).toBe('overview');
    expect(ws.showPr).toHaveBeenCalledWith('t1', PR, expect.any(AbortSignal));
  });

  it('a task switched away from is moved no more', async () => {
    const { useProjects, useReviewModes, view, settle } = await start();
    settle('t1', null);
    useProjects.setState({ activeTaskId: 't2' });
    ws.showPr.mockClear();
    useReviewModes.getState().setMode('t1', PR);
    expect(ws.showPr).not.toHaveBeenCalled();
    expect(view()).toMatchObject({ taskId: 't2' });
  });

  it('a task switch aborts a PR view still loading for the task left', async () => {
    const { useProjects, useReviewModes, settle } = await start();
    settle('t1', null);
    ws.showPr.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    useReviewModes.getState().setMode('t1', PR);
    const signal = (ws.showPr.mock.calls[0] as unknown as [string, PrRef, AbortSignal])[2];
    expect(signal.aborted).toBe(false);
    useProjects.setState({ activeTaskId: 't2' });
    expect(signal.aborted).toBe(true);
  });

  it('a memory ask for the open task ends review mode, shows Agent on Memory, and the sidebar narrow', async () => {
    const { useUi, modeOf, view, settle } = await start();
    settle('t1', PR);
    useUi.getState().setMemoryRequestTaskId('t1');
    expect(useUi.getState().memoryRequestTaskId).toBeNull();
    expect(modeOf('t1')).toBeNull();
    expect(view()).toMatchObject({ view: 'agent', agentPane: 'memory' });
    expect(shell.showNarrow).toHaveBeenCalledTimes(1);
  });

  it('an ask for another task waits until that task is the open one', async () => {
    const { useProjects, useUi, view } = await start();
    useUi.getState().setMemoryRequestTaskId('t2');
    expect(useUi.getState().memoryRequestTaskId).toBe('t2');
    expect(view().view).toBe('files');
    useProjects.setState({ activeTaskId: 't2' });
    expect(useUi.getState().memoryRequestTaskId).toBeNull();
    expect(view()).toMatchObject({ taskId: 't2', view: 'agent', agentPane: 'memory' });
  });

  it('a PR ask enters review mode for it, on Overview, and shows the sidebar narrow', async () => {
    const { useUi, modeOf, view, settle } = await start();
    settle('t1', null);
    useUi.getState().setPrRequest({ taskId: 't1', pr: PR });
    expect(useUi.getState().prRequest).toBeNull();
    expect(modeOf('t1')).toEqual(PR);
    expect(view().view).toBe('overview');
    expect(shell.showNarrow).toHaveBeenCalledTimes(1);
  });

  it("PRs gives way to Files once the branch's last PR from or into it goes", async () => {
    const { taskSidebar, view, listed } = await start();
    listed('t1', {
      branch: 'feat',
      from: [{ number: 7 }],
      into: [],
      linked: [],
    } as unknown as RelevantPrs);
    taskSidebar.show('prs');
    expect(view().view).toBe('prs');
    listed('t1', { branch: 'feat', from: [], into: [], linked: [] } as RelevantPrs);
    expect(view()).toMatchObject({ view: 'files', lastTab: 'files' });
  });

  it('Issues gives way to Files once the remote is on no forge whose items a task links', async () => {
    const { useProjects, taskSidebar, view } = await start();
    const on = (gitRemote: string | null) =>
      useProjects.setState({ projects: [{ ...project, gitRemote }] });
    on('https://github.com/acme/app.git');
    taskSidebar.show('issues');
    expect(view().view).toBe('issues');
    on('https://gitlab.com/acme/app.git');
    expect(view()).toMatchObject({ view: 'files', lastTab: 'files' });
  });

  describe('a tab the person hides', () => {
    it('gives way to Files while it shows, whichever level hides it, the sidebar left as it is', async () => {
      const { useProjects, useSettings, taskSidebar, view, projectTabs } = await start();
      projectTabs({});
      taskSidebar.show('history');
      useSettings.getState().setTaskSidebarTabs({ history: 'hide' });
      expect(view()).toMatchObject({ view: 'files', lastTab: 'files' });

      taskSidebar.show('agent');
      projectTabs({ agent: 'hide', history: 'show' });
      expect(view().view).toBe('files');
      // The project shows what the app hides.
      taskSidebar.show('history');
      expect(view().view).toBe('history');

      const own = { ...task('t1'), sidebarTabs: { history: 'hide' } } as Task;
      useProjects.setState({ tasksByProject: { p1: [own, task('t2')] } });
      expect(view().view).toBe('files');
      expect(shell.showNarrow).not.toHaveBeenCalled();
    });

    it('hidden while it shows a commit, takes the editor back to the working tree', async () => {
      const { useSettings, taskSidebar, view, projectTabs } = await start();
      projectTabs({});
      const commit = { kind: 'commit', hash: 'abc' };
      ws.views.t1 = commit;
      taskSidebar.show('history');
      expect(ws.views.t1).toBe(commit);
      useSettings.getState().setTaskSidebarTabs({ history: 'hide' });
      expect(view().view).toBe('files');
      expect(ws.views.t1).toMatchObject({ kind: 'working' });
    });

    it("is the project's from the start: its file is read with the project list", async () => {
      readLocal.mockImplementation(() => ok({ sidebarTabs: { history: 'hide' } }));
      const { taskSidebar, view } = await start();
      expect(readLocal).toHaveBeenCalledExactlyOnceWith('/p');
      await vi.waitFor(() => {
        taskSidebar.show('history');
        expect(view().view).toBe('files');
      });
    });

    it('hidden from Details, leads back to Files', async () => {
      const { useSettings, taskSidebar, view, projectTabs } = await start();
      projectTabs({});
      taskSidebar.show('history');
      taskSidebar.showDetails();
      useSettings.getState().setTaskSidebarTabs({ history: 'hide' });
      expect(view().view).toBe('details');
      taskSidebar.show(view().lastTab);
      expect(view().view).toBe('files');
    });

    it('still shows for an ask, until another view does', async () => {
      const { useUi, taskSidebar, view, projectTabs } = await start();
      projectTabs({ agent: 'hide' });
      useUi.getState().setMemoryRequestTaskId('t1');
      expect(view()).toMatchObject({ view: 'agent', agentPane: 'memory' });
      // Details and back is the same visit.
      taskSidebar.showDetails();
      taskSidebar.show('agent');
      expect(view().view).toBe('agent');
      taskSidebar.show('files');
      taskSidebar.show('agent');
      expect(view().view).toBe('files');
    });

    it("still shows for an ask made before the project's choice is read", async () => {
      readLocal.mockImplementation(() => new Promise(() => {}));
      const { useUi, view, projectTabs } = await start();
      useUi.getState().setMemoryRequestTaskId('t1');
      projectTabs({ agent: 'hide' });
      expect(view().view).toBe('agent');
    });

    it('goes at once when an ask opened it while its tab showed', async () => {
      const { useUi, useSettings, view, projectTabs } = await start();
      projectTabs({});
      useUi.getState().setMemoryRequestTaskId('t1');
      expect(view().view).toBe('agent');
      useSettings.getState().setTaskSidebarTabs({ agent: 'hide' });
      expect(view().view).toBe('files');
    });

    it('stays in review mode, whose tabs are its own, and goes as the mode ends', async () => {
      const { useReviewModes, useSettings, taskSidebar, view, settle, projectTabs } = await start();
      projectTabs({});
      settle('t1', PR);
      taskSidebar.show('history');
      useSettings.getState().setTaskSidebarTabs({ history: 'hide' });
      expect(view().view).toBe('history');
      useReviewModes.getState().setMode('t1', null);
      expect(view().view).toBe('files');
    });
  });
});
