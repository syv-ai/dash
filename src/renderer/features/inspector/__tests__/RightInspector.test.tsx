// @vitest-environment happy-dom
import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { FileChange, GitStatus } from '@shared/git';
import type { Task } from '@shared/types';
import { gitStatus } from '@renderer/features/git';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useListFold } from '@renderer/features/editor';
import { commands } from '@renderer/state/keyboard';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { inspectorCommands } from '../commands';
import { LIST_DEFAULTS } from '../inspectorWidths';
import { RightInspector } from '../RightInspector';
import { taskSidebar } from '../taskSidebar';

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
  createdByTaskId: null,
  favorite: false,
  protected: false,
  sidebarTabs: {},
  sortOrder: 0,
  tokensBackfilledAt: null,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:20.000Z',
};

const capture = vi.fn((_event: string, _properties?: object) => Promise.resolve({ success: true }));

beforeEach(() => {
  capture.mockClear();
  vi.useFakeTimers();
  taskSidebar.open(TASK.id);
  window.electronAPI = makeElectronApiMock({
    'telemetry:capture': capture,
    getHomeDir: () => '/Users/me',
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
function renderPlanned(task = TASK, { railed = false } = {}) {
  const onPlannedListOver = vi.fn();
  render(
    <ClipboardWriteProvider value={() => {}}>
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
        railed={railed}
        onShow={() => {}}
      />
    </ClipboardWriteProvider>,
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

describe('a link to History, its tab hidden', () => {
  const HIDDEN = { ...TASK, sidebarTabs: { history: 'hide' as const } };
  const COMMIT = {
    hash: 'abc1234def',
    shortHash: 'abc1234',
    subject: 'Keep the header on one line',
    body: '',
    additions: 1,
    deletions: 0,
    authorName: 'Me',
    authorDate: 1_795_000_000,
  };
  const historyTab = () => screen.queryByRole('tab', { name: /^History/ });
  const ok = (data: unknown) => () => Promise.resolve({ success: true, data });

  beforeEach(() => {
    Object.assign(window.electronAPI, {
      getHomeDir: () => '/Users/me',
      'editor:listCommits': ok([COMMIT]),
      'git:getUpstreamCommits': ok({ unpushed: [COMMIT.hash], upstreamHead: null }),
    });
    gitStatus.set(TASK.path, {
      branch: TASK.branch,
      headSha: COMMIT.hash,
      hasUpstream: true,
      upstream: { remote: 'origin', branch: TASK.branch },
      ahead: 1,
      behind: 0,
      files: [],
    } satisfies GitStatus);
  });

  it.each([
    ["Details' last commit", { name: COMMIT.subject }],
    ["Details' ahead count", { name: /1\s*ahead/ }],
  ])('%s shows it, its tab with it', async (_link, link) => {
    taskSidebar.showDetails();
    renderPlanned(HIDDEN);
    await frame();
    expect(historyTab()).toBeNull();
    fireEvent.click(screen.getByRole('button', link));
    await frame();
    expect(historyTab()?.getAttribute('aria-selected')).toBe('true');
  });

  it("the rail's ahead and behind show it, its tab with it", async () => {
    renderPlanned(HIDDEN, { railed: true });
    await frame();
    expect(historyTab()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /show History$/ }));
    await frame();
    expect(screen.queryByRole('tab', { name: /^History/, selected: true, hidden: true })).not.toBe(
      null,
    );
  });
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

describe('the tabs shown', () => {
  // happy-dom rejects a cancelled animation's `finished`, which nobody reads.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getAnimations').mockReturnValue([]);
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    focused = true;
  });
  let focused: boolean;
  const shownTabs = () =>
    capture.mock.calls
      .filter(([event]) => event === 'sidebar_tab_shown')
      .map(([, properties]) => properties);
  const second = () => act(() => vi.advanceTimersByTimeAsync(1_000));

  it('are counted once each has stayed, the first too', async () => {
    renderPlanned();
    await second();
    expect(shownTabs()).toEqual([{ tab: 'files' }]);
    act(() => taskSidebar.show('history'));
    await act(() => vi.advanceTimersByTimeAsync(300));
    act(() => taskSidebar.showDetails());
    await second();
    expect(shownTabs()).toEqual([{ tab: 'files' }]);
    act(() => taskSidebar.show('history'));
    await second();
    expect(shownTabs()).toEqual([{ tab: 'files' }, { tab: 'history' }]);
  });

  it('are counted again each day a window left open is in front, and not on one it is not', async () => {
    vi.setSystemTime(Date.UTC(2026, 0, 1, 23, 58));
    renderPlanned();
    await second();
    expect(shownTabs()).toHaveLength(1);
    const minutes = (n: number) => act(() => vi.advanceTimersByTimeAsync(n * 60_000));
    await minutes(4);
    expect(shownTabs()).toEqual([{ tab: 'files' }, { tab: 'files' }]);
    await minutes(30);
    expect(shownTabs()).toHaveLength(2);
    focused = false;
    vi.setSystemTime(Date.UTC(2026, 0, 3, 0, 1));
    await minutes(5);
    expect(shownTabs()).toHaveLength(2);
    focused = true;
    act(() => void window.dispatchEvent(new Event('focus')));
    await second();
    expect(shownTabs()).toHaveLength(3);
  });

  it('are not counted while the sidebar rests on its rail', async () => {
    renderPlanned(TASK, { railed: true });
    await second();
    expect(shownTabs()).toEqual([]);
  });
});

it('counts a tab hidden in Details', async () => {
  taskSidebar.showDetails();
  renderPlanned();
  await frame();
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'History tab' }), { key: 'Enter' });
  await frame();
  fireEvent.click(screen.getByRole('option', { name: 'Hide' }));
  expect(capture.mock.calls.filter(([event]) => event === 'sidebar_tab_hidden')).toEqual([
    ['sidebar_tab_hidden', { tab: 'history', level: 'task' }],
  ]);
});
