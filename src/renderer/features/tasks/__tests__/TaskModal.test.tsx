// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account } from '@shared/accounts';
import type { LevelPlace, PlacedReading } from '@shared/leveledSettings';
import type { CreateTaskOptions, Project, Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { openNewTask } from '../newTask';
import { TaskModal } from '../TaskModal';

const MAIN: Account = { id: 'default', name: 'Default', configDir: null };
const WORK: Account = { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' };
const HOME: Account = { id: 'three', name: 'Home', configDir: '/home/me/.claude-home' };

/** What a new task inherits, by where it would go. */
const inherits = ({ mainTaskId }: { mainTaskId: string | null }): PlacedReading['inherited'] =>
  mainTaskId ? { value: 'two', from: 'mainTask' } : { value: 'default', from: 'app' };

/** Holds back what a task under the main one inherits, until it is called. */
let landUnderMain: Promise<void>;

const read = vi.fn(async ({ place }: { place: LevelPlace }) => {
  const { mainTaskId } = place as { mainTaskId: string | null };
  if (mainTaskId) await landUnderMain;
  return {
    success: true,
    data: { own: null, inherited: inherits({ mainTaskId }), held: null, runsOn: null },
  };
});

beforeEach(() => {
  levelReading.clear();
  read.mockClear();
  onCreate.mockClear();
  landUnderMain = Promise.resolve();
  const none = () => Promise.resolve({ success: true, data: [] });
  window.electronAPI = makeElectronApiMock({
    'levels:get': read,
    'workspaceConfig:read': () => Promise.resolve({ success: true, data: null }),
    'claude:bypassAvailability': () => Promise.resolve({ success: false, error: 'unread' }),
    'claude:listAgents': none,
    'claude:listSlashCommands': none,
    'control:info': () => Promise.resolve({ success: false, error: 'unread' }),
  }) as unknown as typeof window.electronAPI;
  useAccounts.setState({ accounts: [MAIN, WORK, HOME] });
  useProjects.setState({
    projects: [{ id: 'p1', path: '/repo', isGitRepo: false } as Project],
    tasksByProject: {
      p1: [{ id: 'main', projectId: 'p1', name: 'The main one', sessionId: null } as Task],
    },
  });
});

const onCreate = vi.fn((_: CreateTaskOptions) => Promise.resolve(false));

const show = () =>
  render(
    <TaskModal
      projectPath="/repo"
      projectId="p1"
      isGitRepo={false}
      gitRemote={null}
      ghAvailable={false}
      adoConfigured={false}
      onClose={() => {}}
      onCreate={onCreate}
    />,
  );

const chosen = () =>
  screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent;

async function putUnderMain() {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Main task' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'The main one' }));
}

it('shows the inherited account in its first frame, each account once', async () => {
  await openNewTask('p1');
  expect(useUi.getState().showTaskModal).toBe(true);
  show();
  expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
    'Main accountWhere new tasks startNo figures yet',
    'WorkNo figures yet',
    'HomeNo figures yet',
  ]);
  expect(chosen()).toContain('Main account');
  expect(screen.getByRole('button', { name: 'Create task on Main account' })).toBeTruthy();
});

it('moves with the main task until the person picks, and then stays', async () => {
  await openNewTask('p1');
  show();
  await putUnderMain();
  await waitFor(() => expect(chosen()).toContain("WorkThe main task's account"));

  fireEvent.click(screen.getByRole('radio', { name: /^Home/ }));
  expect(chosen()).toContain('Home');
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Main task' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'None' }));
  await waitFor(() =>
    expect(screen.getByRole('radio', { name: /^Main account/ }).textContent).toContain(
      'Where new tasks start',
    ),
  );
  expect(chosen()).toContain('Home');

  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Go' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create task on Home' }));
  await waitFor(() => expect(onCreate).toHaveBeenCalled());
  expect(onCreate.mock.lastCall![0].account).toBe('three');
});

it('keeps the inherited account when the person presses it', async () => {
  await openNewTask('p1');
  show();
  fireEvent.click(screen.getByRole('radio', { name: /^Main account/ }));
  await putUnderMain();
  await waitFor(() =>
    expect(screen.getByRole('radio', { name: /^Work/ }).textContent).toContain('The main task'),
  );
  expect(chosen()).toContain('Main account');
});

it('decides nothing of copying the conversation by the account shown while the new one is read', async () => {
  let land = () => {};
  landUnderMain = new Promise((resolve) => (land = resolve));
  const main = { id: 'main', projectId: 'p1', name: 'The main one', sessionId: 's' } as Task;
  useProjects.setState({ tasksByProject: { p1: [{ ...main, sessionHome: 'two' }] } });
  await openNewTask('p1');
  show();
  await putUnderMain();
  const copy = await screen.findByRole('switch', { name: 'Copy its conversation' });
  expect(chosen()).toContain('Main account');
  expect(screen.queryByText(/^Only on Work/)).toBeNull();
  fireEvent.click(copy);
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Go' } });
  fireEvent.click(screen.getByRole('button', { name: /^Create task/ }));
  await waitFor(() => expect(onCreate).toHaveBeenCalled());
  expect(onCreate.mock.lastCall![0].copyConversation).toBe(true);

  land();
  await waitFor(() => expect(chosen()).toContain('Work'));
  expect(screen.queryByText(/^Only on Work/)).toBeNull();
  // Read, an account that is another one does decide.
  fireEvent.click(screen.getByRole('radio', { name: /^Home/ }));
  expect(screen.getByText(/^Only on Work/)).toBeTruthy();
});

it('says nothing of accounts with one', async () => {
  useAccounts.setState({ accounts: [MAIN] });
  await openNewTask('p1');
  show();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByRole('button', { name: 'Create task' })).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
});
