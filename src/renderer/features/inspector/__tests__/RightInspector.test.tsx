// @vitest-environment happy-dom
import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { FileChange } from '@shared/git';
import type { Task } from '@shared/types';
import { gitStatus } from '@renderer/features/git';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useListFold } from '@renderer/features/editor';
import { commands } from '@renderer/state/keyboard';
import { inspectorCommands } from '../commands';
import { LIST_DEFAULTS } from '../inspectorWidths';
import { RightInspector } from '../RightInspector';

const TASK: Task = {
  id: 't1',
  projectId: 'p1',
  name: 'Fix the header',
  branch: 'fix/header',
  path: '/Users/me/repo/.claude/worktrees/fix-header',
  useWorktree: true,
  permissionMode: 'acceptEdits',
  model: 'opus',
  branchCreatedByDash: true,
  linkedItems: null,
  contextPrompt: null,
  previousPath: null,
  jobId: null,
  sessionId: null,
  sessionStoppedAt: null,
  archivedAt: null,
  dashAccess: false,
  extraArgs: null,
  addDirs: [],
  effort: null,
  agent: null,
  env: {},
  denyInsteadOfPrompting: false,
  parentTaskId: null,
  favorite: false,
  protected: false,
  sidebarTabs: {},
  sortOrder: 0,
  tokensBackfilledAt: null,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:20.000Z',
};

beforeEach(() => {
  vi.useFakeTimers();
  window.electronAPI = makeElectronApiMock({
    'drawerTabs:ensureShell': () => Promise.resolve({ success: true, data: null }),
  }) as unknown as typeof window.electronAPI;
  // happy-dom lays nothing out; the panel library shares out its panels' widths.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** The task sidebar expanded, its list column's share planned at 22%. */
function renderPlanned(task = TASK) {
  const onPlannedListOver = vi.fn();
  render(
    <RightInspector
      task={task}
      diff={{ cwd: TASK.path, filePath: '' }}
      expanded
      motion={null}
      plannedListPct={22}
      onPlannedListOver={onPlannedListOver}
      terminalTheme={{}}
      isDark
      onViewDiff={() => {}}
      onOpenEditor={() => {}}
      onNarrow={() => {}}
      onCloseDiff={() => {}}
      shellDrawerRef={createRef()}
      onTaskSettings={() => {}}
      railed={false}
      onShow={() => {}}
    />,
  );
  return { onPlannedListOver };
}

/** Past the frame the column takes its width in. */
const frame = () => act(() => vi.advanceTimersByTimeAsync(20));
/** The list column's share of the row, in %. */
const listShare = () => screen.getByTestId('list').style.flexGrow;

it('splits at the planned share, before the frame that sizes the column, and says once that it has it', async () => {
  const { onPlannedListOver } = renderPlanned();
  expect(listShare()).toBe('22');

  await frame();
  expect(listShare()).toBe('22');
  expect(onPlannedListOver).toHaveBeenCalledOnce();
});

it('counts a partly staged file once on the Files tab', () => {
  const change = (path: string, staged: boolean): FileChange => ({
    path,
    status: 'modified',
    staged,
    additions: 1,
    deletions: 0,
  });
  gitStatus.set(TASK.path, {
    branch: TASK.branch,
    headSha: null,
    hasUpstream: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [change('a.ts', true), change('a.ts', false), change('b.ts', false)],
  });
  renderPlanned();
  expect(screen.getByRole('tab', { name: /^Files/ }).textContent).toMatch(/\D2$/);
});

it('has no tab, and no command, for a view the task hides', async () => {
  onTestFinished(commands.register(inspectorCommands));
  renderPlanned({ ...TASK, sidebarTabs: { agent: 'hide' } });
  await frame();
  expect(screen.queryByRole('tab', { name: 'Agent' })).toBeNull();
  expect(commands.run('view.agent', null)).toBe(false);
  expect(commands.run('view.files', null)).toBe(true);
});

it("gives the list column its mode's default width on a double click of the divider", async () => {
  renderPlanned();
  await frame();

  const divider = screen.getByTestId('list').previousElementSibling!;
  act(() => void fireEvent.doubleClick(divider));
  expect(listShare()).toBe(String(LIST_DEFAULTS.normal));
});

it('leaves an unfolded list column that mounted folded open on a double click just beside its divider', async () => {
  // The library takes a press a little outside the divider's box, which it measures.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const [x, width] =
      this.dataset.slot === 'resizable-handle'
        ? [696, 8]
        : this.id === 'main'
          ? [0, 700]
          : this.id === 'list'
            ? [700, 300]
            : [0, 1000];
    return new DOMRect(x, 0, width, 800);
  });
  // happy-dom doesn't reflect it, and the library passes over a divider whose own isn't null.
  Object.defineProperty(HTMLElement.prototype, 'ariaDisabled', { configurable: true, value: null });
  onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'ariaDisabled'));
  useListFold.setState({ listFolded: true });
  renderPlanned();
  await frame();
  act(() => useListFold.getState().setListFolded(false));
  await frame();
  const open = listShare();
  expect(Number(open)).toBeGreaterThan(10);

  fireEvent.doubleClick(screen.getByTestId('main'), { clientX: 695, clientY: 400 });
  expect(listShare()).toBe(open);
});
