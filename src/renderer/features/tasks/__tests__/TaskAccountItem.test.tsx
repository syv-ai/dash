// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account } from '@shared/accounts';
import type { PlacedReading } from '@shared/leveledSettings';
import type { Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { TaskActions } from '../TaskActions';
import { TaskContextMenu } from '../TaskContextMenu';

const TASK = {
  id: 't1',
  projectId: 'p1',
  name: 'Fix it',
  path: '/repo',
  sessionHome: null,
} as Task;
const MAIN: Account = { id: 'default', name: 'Default', configDir: null };
const WORK: Account = { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' };

let reading: PlacedReading;
const set = vi.fn();

beforeEach(() => {
  levelReading.clear();
  reading = { own: null, inherited: { value: 'default', from: 'app' }, held: null, runsOn: null };
  set.mockReset().mockResolvedValue({ success: true });
  window.electronAPI = makeElectronApiMock({
    'levels:get': () => Promise.resolve({ success: true, data: reading }),
    'levels:set': set,
    'claude:bypassAvailability': () => Promise.resolve({ success: false, error: 'unread' }),
  }) as unknown as typeof window.electronAPI;
  useAccounts.setState({ accounts: [MAIN, WORK] });
  useProjects.setState({ tasksByProject: { p1: [TASK] } });
  useRuntime.setState({
    limitUsage: {
      two: {
        shown: { sevenDay: { usedPercentage: 12, resetsAt: 0 } },
        histories: {},
        paces: {},
      },
    } as never,
  });
});

const nothing = () => {};
const handlers = {
  taskId: 't1',
  onOpenIde: nothing,
  onSettings: nothing,
  onArchive: nothing,
  onDelete: nothing,
};

const MENUS = {
  'the "…" menu': () => {
    render(<TaskActions {...handlers} onClose={nothing} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
  },
  'the right-click menu': () => {
    render(
      <TaskContextMenu {...handlers} onSleep={nothing}>
        <button>row</button>
      </TaskContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText('row'));
  },
};

/** Open the Account row's submenu; its rows, once `count` accounts are there. */
async function openAccounts() {
  const trigger = await screen.findByRole('menuitem', { name: /^Account/ });
  await waitFor(() => expect(trigger.textContent).toMatch(/^Account./));
  fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  return { trigger, rows: await screen.findAllByRole('menuitemradio') };
}

it.each(Object.entries(MENUS))(
  '%s lists each account once and moves the task to the one picked',
  async (_, open) => {
    open();
    const { trigger, rows } = await openAccounts();
    expect(trigger.textContent).toBe('AccountMain account');
    expect(rows.map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([
      ['Main account', 'true'],
      ['WorkWeekly 12%', 'false'],
    ]);
    fireEvent.click(rows[1]!);
    expect(set).toHaveBeenCalledWith({
      key: 'account',
      scope: { scope: 'task', id: 't1' },
      value: 'two',
    });
  },
);

it('with a conversation, offers no other account and says why in the open', async () => {
  reading = { ...reading, held: { value: 'two', setsUnder: true } };
  MENUS['the "…" menu']();
  const { trigger, rows } = await openAccounts();
  await screen.findByText('It has a conversation, which stays on its account.');
  expect(trigger.textContent).toBe('AccountWork');
  expect(rows.map((r) => r.getAttribute('aria-disabled'))).toEqual(['true', null]);
  // Its own is no choice for the tasks under it either: that is Details'.
  fireEvent.click(rows[1]!);
  expect(set).not.toHaveBeenCalled();
});

it('has no such row with one account', async () => {
  useAccounts.setState({ accounts: [MAIN] });
  MENUS['the "…" menu']();
  await screen.findByRole('menuitem', { name: 'Task settings' });
  expect(screen.queryByRole('menuitem', { name: /^Account/ })).toBeNull();
});
