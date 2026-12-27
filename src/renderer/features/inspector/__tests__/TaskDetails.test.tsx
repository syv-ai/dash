// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { GitStatus } from '@shared/git';
import type { Project, Task } from '@shared/types';
import { gitStatus } from '@renderer/features/git';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { commands } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { inspectorCommands, VIEW_DETAILS } from '../commands';
import { TaskDetails } from '../TaskDetails';

const task = (over: Partial<Task> = {}) =>
  ({
    id: 't1',
    projectId: 'p1',
    name: 'Fix the header',
    branch: 'fix/header',
    path: '/repo/header',
    useWorktree: true,
    permissionMode: 'default',
    model: 'opus',
    linkedItems: [{ provider: 'github', id: 7, title: 'Seven' }],
    contextPrompt: 'Be brief',
    sessionId: null,
    sessionHome: null,
    addDirs: [],
    env: {},
    sidebarTabs: {},
    showConversation: null,
    ...over,
  }) as Task;

const PUSHED: GitStatus = {
  branch: 'fix/header',
  headSha: 'abc',
  hasUpstream: true,
  upstream: { remote: 'origin', branch: 'fix/header' },
  ahead: 0,
  behind: 0,
  files: [],
};
const PR = { number: 12, title: 'Fix it', state: 'open', url: 'https://x/12', current: true };

/** Main's answer to the PR lookup, given when the test says. */
let answerPrs: (prs: unknown[]) => void;
let seq = 0;

beforeEach(() => {
  levelReading.clear();
  const ok = (data: unknown) => Promise.resolve({ success: true, data });
  const reading = { own: null, inherited: { value: 'two', from: 'app' }, held: null, runsOn: null };
  window.electronAPI = makeElectronApiMock({
    getHomeDir: () => '/Users/me',
    'levels:get': () => ok(reading),
    'git:getStatus': () => ok(PUSHED),
    'editor:listCommits': () => ok([]),
    'editor:commitLinks': () => ok(null),
    'task:lastActive': () => ok({}),
    'pr:forCheckout': () =>
      new Promise((resolve) => {
        answerPrs = (prs) => resolve({ success: true, data: { prs, linked: [] } });
      }),
  }) as unknown as typeof window.electronAPI;
  useAccounts.setState({
    accounts: [
      { id: 'default', name: 'Default', configDir: null },
      { id: 'two', name: 'Work', configDir: '/w' },
    ],
  });
  useUi.setState({ sectionsOpen: {} });
});

/** Details of a task of its own, so no other test's PR lookup is held for it. */
function show(over: Partial<Task> = {}) {
  const shown = task({ id: `t${++seq}`, path: `/repo/${seq}`, ...over });
  useProjects.setState({
    projects: [
      { id: 'p1', name: 'Dash', path: '/repo', isGitRepo: true, gitRemote: 'git@x:a/b' } as Project,
    ],
    tasksByProject: { p1: [shown] },
  });
  render(
    <ClipboardWriteProvider value={() => {}}>
      <TaskDetails
        task={shown}
        onEditSettings={() => {}}
        onOpenCommit={() => {}}
        syncLinks={{} as never}
      />
    </ClipboardWriteProvider>,
  );
  return shown;
}

const headings = () => screen.getAllByRole('heading').map((h) => h.textContent);

it('lists what the task is and runs on first, then git, its tabs and the PRs', async () => {
  show();
  await waitFor(() => expect(headings()).toContain('Pull requests'));
  await act(async () => answerPrs([PR]));
  expect(headings()).toEqual([
    'Task',
    'Account',
    'Session',
    'Git',
    'Sidebar tabs',
    'Pull requests',
    'Linked items',
    'Context prompt',
  ]);
  expect(screen.getByText('Fix it')).toBeTruthy();
});

it('keeps a pushed branch’s place for its PR while it is looked up, and drops it when there is none', async () => {
  show();
  await waitFor(() => expect(headings()).toContain('Pull requests'));
  await act(async () => answerPrs([]));
  await waitFor(() => expect(headings()).not.toContain('Pull requests'));
});

it('waits for no PR on a branch that was never pushed', async () => {
  window.electronAPI = Object.assign(window.electronAPI, {
    'git:getStatus': () =>
      Promise.resolve({ success: true, data: { ...PUSHED, hasUpstream: false, upstream: null } }),
  });
  const shown = show();
  await waitFor(() => expect(gitStatus.get(shown.path).data).toBeDefined());
  expect(screen.getByText('No upstream')).toBeTruthy();
  expect(headings()).not.toContain('Pull requests');
});

it('keeps a fold as the other drawers do, and has no Account with one account', () => {
  useAccounts.setState({ accounts: [{ id: 'default', name: 'Default', configDir: null }] });
  show();
  expect(headings()).not.toContain('Account');
  const session = screen.getByRole('button', { name: 'Session' });
  expect(session.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(session);
  expect(session.getAttribute('aria-expanded')).toBe('false');
  expect(useUi.getState().sectionsOpen).toEqual({ 'details.session': false });
});

it('Switch account brings the Account section into sight in a Details already open', () => {
  onTestFinished(commands.register(inspectorCommands));
  onTestFinished(commands.offer(() => ({ [VIEW_DETAILS]: () => {} })));
  const scrolledTo: (string | null | undefined)[] = [];
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
    this: Element,
  ) {
    scrolledTo.push(this.nextElementSibling?.textContent);
  });
  onTestFinished(() => spy.mockRestore());
  show();
  expect(scrolledTo).toEqual([]);
  act(() => void commands.run('task.switchAccount', null));
  expect(scrolledTo).toEqual(['Account']);
  fireEvent.click(screen.getByRole('button', { name: 'Account' }));
  act(() => void commands.run('task.switchAccount', null));
  expect(screen.getByRole('button', { name: 'Account' }).getAttribute('aria-expanded')).toBe(
    'true',
  );
  expect(scrolledTo).toEqual(['Account', 'Account']);
});

it('Switch account shows Details with its Account section open, and is inert with one account', () => {
  onTestFinished(commands.register(inspectorCommands));
  const showDetails = vi.fn();
  onTestFinished(commands.offer(() => ({ [VIEW_DETAILS]: showDetails })));
  useUi.setState({ sectionsOpen: { 'details.account': false } });
  expect(commands.run('task.switchAccount', null)).toBe(true);
  expect(showDetails).toHaveBeenCalledOnce();
  expect(useUi.getState().sectionsOpen['details.account']).toBe(true);

  useAccounts.setState({ accounts: [{ id: 'default', name: 'Default', configDir: null }] });
  expect(commands.run('task.switchAccount', null)).toBe(false);
});
