// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account, AccountSignIn } from '@shared/accounts';
import type { LevelPlace } from '@shared/leveledSettings';
import type { Project } from '@shared/types';
import { runInit } from '@renderer/platform';
import { accountsModule, accountTaskCounts, levelReading } from '@renderer/state/accounts';

/** The terminal needs a canvas; what it runs, and that it ended, is what the dialog hears of it. */
const terminal = vi.hoisted(() => ({ run: null as null | (() => void) }));
vi.mock('@renderer/features/terminal/views', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CommandTerminal: ({
    start,
    onStarting,
  }: {
    start: (size: object) => void;
    onStarting: () => () => void;
  }) => {
    const stop = useRef(() => {});
    useEffect(() => () => stop.current(), []);
    terminal.run = () => {
      stop.current = onStarting();
      start({ cols: 80, rows: 24 });
    };
    return <div>terminal</div>;
  },
}));

import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { accountSignIn } from '../accountActions';
import { SettingsModal } from '../SettingsModal';

let accounts: Account[];
let signIns: Record<string, AccountSignIn>;
/** The account the app says new tasks start on. */
let appAccount: string | null;
/** Holds each `accounts:readSignIn` while set. */
let answer: Promise<{ success: boolean; error?: string } | null> | null;
let tell: (channel: string, payload: unknown) => void;
const calls: [string, unknown][] = [];

beforeEach(() => {
  accounts = [{ id: 'default', name: 'Default', configDir: null }];
  signIns = { default: { signedIn: true, email: 'me@example.com' } };
  calls.length = 0;
  answer = null;
  appAccount = null;
  accountSignIn.clear();
  levelReading.clear();
  accountTaskCounts.clear();
  useProjects.setState({ projects: [] });
  const heard = new Map<string, (payload: unknown) => void>();
  tell = (channel, payload) => act(() => heard.get(channel)?.(payload));
  const ok = (data?: unknown) => ({ success: true, data });
  const refused = (field: string, error: string) => ({
    success: false,
    code: 'VALIDATION',
    error,
    data: { field },
  });
  window.electronAPI = {
    getHomeDir: () => '/home/me',
    on: ((channel: string, handler: (payload: unknown) => void) => {
      heard.set(channel, handler);
      return () => heard.delete(channel);
    }) as never,
    invoke: (async (
      channel: string,
      args: { id: string; name: string; folder: string; firstName?: string },
    ) => {
      calls.push([channel, args]);
      if (channel === 'accounts:list') return ok(accounts);
      if (channel === 'accounts:countTasks') return ok({ default: 9 });
      if (channel === 'levels:get') {
        const { place } = args as unknown as { place: LevelPlace };
        const own = place.scope === 'app' ? appAccount : null;
        return ok({ own, inherited: { value: 'default', from: 'app' }, held: null, runsOn: null });
      }
      if (channel === 'accounts:readSignIn') return (await answer) ?? ok(signIns[args.id]);
      if (channel === 'accounts:add') {
        if (args.name === 'Taken') return refused('name', 'That name is taken.');
        if (args.firstName === 'Taken') return refused('firstName', 'That name is taken.');
        if (args.folder === '/file') return refused('folder', 'That is a file.');
        const account = { id: 'two', name: args.name, configDir: '/home/me/.claude-work' };
        accounts = [...accounts, account];
        signIns.two = { signedIn: false, email: null };
        return ok(account);
      }
      return ok();
    }) as never,
  } as unknown as typeof window.electronAPI;
});

const show = async () => {
  const stop = runInit(accountsModule.init);
  useUi.getState().openSettings('accounts');
  render(<SettingsModal onShowWhatsNew={() => {}} onClose={() => {}} />);
  await screen.findByText(/me@example\.com/);
  return stop;
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('adds an account on a folder named after it, then signs in to it', async () => {
  const stop = await show();
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
  type('Name', 'Taken');
  screen.getByRole('button', { name: 'Folder ~/.claude-taken' });
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));
  await screen.findByText('That name is taken.');
  type('Name', 'Work');
  type('Name the one you have now', 'Personal');
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));

  await screen.findByRole('heading', { name: 'Sign in to Work' });
  expect(calls).toContainEqual([
    'accounts:add',
    { name: 'Work', folder: '~/.claude-work', firstName: 'Personal' },
  ]);
  act(() => terminal.run!());
  expect(calls).toContainEqual(['accounts:startSignIn', { id: 'two', cols: 80, rows: 24 }]);
  signIns.two = { signedIn: true, email: 'work@example.com' };
  tell('pty:exit:signIn:two', { exitCode: 0 });
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Signed in as work@example.com.'),
  );
  stop();
});

it('offers to sign in only where nobody is', async () => {
  accounts.push({ id: 'two', name: 'Work', configDir: '/home/me/.claude-work' });
  signIns.two = { signedIn: false, email: null };
  const stop = await show();
  await screen.findByText('Not signed in');
  expect(screen.getAllByRole('button', { name: 'Sign in' })).toHaveLength(1);
  stop();
});

it('lists an account as main says the accounts changed', async () => {
  const stop = await show();
  accounts = [...accounts, { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' }];
  signIns.two = { signedIn: true, email: 'work@example.com' };
  tell('accounts:changed', undefined);
  await screen.findByText(/work@example\.com/);
  stop();
});

it('says that it is asking, not that nobody is signed in, until Claude Code answers', async () => {
  const stop = await show();
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
  type('Name', 'Work');
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));
  await screen.findByRole('heading', { name: 'Sign in to Work' });
  // Nobody was, before.
  tell('accounts:changed', { count: 2 });
  await screen.findByText('Not signed in');
  const end = async (reply: Awaited<NonNullable<typeof answer>>) => {
    let settle = (_: typeof reply) => {};
    answer = new Promise((resolve) => (settle = resolve));
    act(() => terminal.run!());
    tell('pty:exit:signIn:two', { exitCode: 0 });
    expect((await screen.findByRole('status')).textContent).toMatch(/^Asking Claude Code/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await act(async () => settle(reply));
  };
  await end(null);
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Nobody is signed in yet.'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await end({ success: false, error: 'timed out' });
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/didn’t say who/));
  stop();
});

const WORK: Account = { id: 'two', name: 'Work', configDir: '/home/me/.claude-work' };
const card = (name: string) => within(screen.getByRole('article', { name }));
/** The rows of an account's menu, opened. */
const menuOf = async (name: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: `More for ${name}` }), { key: 'Enter' });
  return (await screen.findAllByRole('menuitem')).map((row) => row.textContent);
};

it('says who each is, what is on it, its limits and where new tasks start', async () => {
  accounts.push(WORK);
  signIns.two = { signedIn: true, email: 'work@example.com' };
  const limits = { fiveHour: null, sevenDay: { usedPercentage: 61.4, resetsAt: 0 } };
  useRuntime.setState({ limitUsage: { default: { shown: limits, histories: {}, paces: {} } } });
  const stop = await show();
  await card('Main account').findByText('9 tasks');
  await card('Work').findByText('0 tasks');
  await card('Main account').findByText('New tasks start here');
  expect(card('Work').queryByText('New tasks start here')).toBeNull();
  card('Work').getByText('No figures yet');

  expect(await menuOf('Work')).toEqual([
    'Start new tasks here',
    'Rename…',
    'Sign in again…',
    'Show its folder',
    'Remove…',
  ]);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Start new tasks here' }));
  await waitFor(() =>
    expect(calls).toContainEqual([
      'levels:set',
      { key: 'account', scope: { scope: 'app' }, value: 'two' },
    ]),
  );
  appAccount = 'two';
  tell('levels:changed', { key: 'account' });
  await card('Work').findByText('New tasks start here');

  fireEvent.click(card('Main account').getByRole('button', { name: /5-hour 0%, Weekly 61%/ }));
  expect(useUi.getState().settingsPage).toBe('usage');
  stop();
});

it('offers nothing to choose with one account', async () => {
  useProjects.setState({ projects: [{ id: 'p1', name: 'dash' } as Project] });
  const stop = await show();
  expect(screen.queryByText('New tasks start here')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
  expect(screen.queryByText('Limit circles')).toBeNull();
  // The first account is Claude Code's own, and stays.
  expect(await menuOf('Main account')).toEqual(['Rename…', 'Sign in again…', 'Show its folder']);
  stop();
});

it('gives a project an account, and the circles to every account', async () => {
  accounts.push(WORK);
  useProjects.setState({ projects: [{ id: 'p1', name: 'dash' } as Project] });
  const stop = await show();
  const picker = await screen.findByRole('combobox', { name: 'Account for dash' });
  expect(picker.textContent).toBe('Main account');
  fireEvent.keyDown(picker, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Work' }));
  expect(calls).toContainEqual([
    'levels:set',
    { key: 'account', scope: { scope: 'project', id: 'p1' }, value: 'two' },
  ]);
  fireEvent.click(screen.getByRole('radio', { name: 'Every account' }));
  expect(useSettings.getState().limitCircles).toBe('every');
  stop();
});

it('says a refusal at the input it is about, the folder unfolded for it', async () => {
  const stop = await show();
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
  /** The one input a refusal is at, by what describes it. */
  const refusedAt = async (text: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));
    await waitFor(() => expect(document.querySelectorAll('[aria-invalid=true]')).toHaveLength(1));
    const input = document.querySelector<HTMLInputElement>('[aria-invalid=true]')!;
    const by = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(by?.textContent).toBe(text);
    return input;
  };
  type('Name', 'Taken');
  expect(await refusedAt('That name is taken.')).toBe(screen.getByLabelText('Name'));
  type('Name', 'Work');
  type('Name the one you have now', 'Taken');
  await waitFor(async () =>
    expect(await refusedAt('That name is taken.')).toBe(
      screen.getByLabelText('Name the one you have now'),
    ),
  );
  type('Name the one you have now', '');
  const disclosure = screen.getByRole('button', { name: /^Folder ~/ });
  fireEvent.click(disclosure);
  type('Folder path', '/file');
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute('aria-expanded')).toBe('false');
  await waitFor(async () =>
    expect(await refusedAt('That is a file.')).toBe(screen.getByLabelText('Folder path')),
  );
  expect(disclosure.getAttribute('aria-expanded')).toBe('true');
  stop();
});

it('asks for a name for the first account alone, and sends none once it has one', async () => {
  const stop = await show();
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
  type('Name', 'Work');
  type('Name the one you have now', 'Mine');
  // Named elsewhere meanwhile, beside a second that an earlier Dash let be named Default.
  accounts = [
    { id: 'default', name: 'Personal', configDir: null },
    { id: 'old', name: 'Default', configDir: '/old' },
  ];
  tell('accounts:changed', { count: 2 });
  await waitFor(() => expect(screen.queryByLabelText('Name the one you have now')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));
  await waitFor(() =>
    expect(calls).toContainEqual(['accounts:add', { name: 'Work', folder: '~/.claude-work' }]),
  );
  stop();
});
