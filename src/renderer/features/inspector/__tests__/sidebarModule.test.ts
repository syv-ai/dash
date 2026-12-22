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
import type { Project, Task } from '@shared/types';
// Transforms the module graph while the file is collected, which no test
// timeout bounds: each `start` re-imports it after `vi.resetModules`, and a
// first cold transform inside a test outlasts the timeout under load.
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
  return { useProjects, useUi, useReviewModes, modeOf, taskSidebar, view, settle, listed };
}

beforeEach(() => {
  ws.views = {};
  vi.clearAllMocks();
  api = makeElectronApiMock();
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
});
