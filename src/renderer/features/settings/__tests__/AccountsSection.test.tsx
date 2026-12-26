// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account, AccountSignIn } from '@shared/accounts';
import { runInit } from '@renderer/platform';
import { accountsModule } from '@renderer/state/accounts';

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

import { AccountsSection } from '../AccountsSection';

let accounts: Account[];
let signIns: Record<string, AccountSignIn>;
/** Holds each `accounts:readSignIn` while set. */
let answer: Promise<{ success: boolean; error?: string } | null> | null;
let tell: (channel: string, payload: unknown) => void;
const calls: [string, unknown][] = [];

beforeEach(() => {
  accounts = [{ id: 'default', name: 'Default', configDir: null }];
  signIns = { default: { signedIn: true, email: 'me@example.com' } };
  calls.length = 0;
  answer = null;
  const heard = new Map<string, (payload: unknown) => void>();
  tell = (channel, payload) => act(() => heard.get(channel)?.(payload));
  const ok = (data?: unknown) => ({ success: true, data });
  window.electronAPI = {
    getHomeDir: () => '/home/me',
    on: ((channel: string, handler: (payload: unknown) => void) => {
      heard.set(channel, handler);
      return () => heard.delete(channel);
    }) as never,
    invoke: (async (channel: string, args: { id: string; name: string; folder: string }) => {
      calls.push([channel, args]);
      if (channel === 'accounts:list') return ok(accounts);
      if (channel === 'accounts:readSignIn') return (await answer) ?? ok(signIns[args.id]);
      if (channel === 'accounts:add') {
        if (args.name === 'Taken') {
          return { success: false, error: 'There is an account named Taken already.' };
        }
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
  render(<AccountsSection />);
  await screen.findByText(/me@example\.com/);
  return stop;
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('adds an account on a folder named after it, then signs in to it', async () => {
  const stop = await show();
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
  type('Name', 'Taken');
  expect(screen.getByLabelText<HTMLInputElement>('Folder').value).toBe('~/.claude-taken');
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));
  await screen.findByText(/an account named Taken already/);
  type('Name', 'Work');
  fireEvent.click(screen.getByRole('button', { name: 'Add and sign in' }));

  await screen.findByRole('heading', { name: 'Sign in to Work' });
  expect(calls).toContainEqual(['accounts:add', { name: 'Work', folder: '~/.claude-work' }]);
  act(() => terminal.run!());
  expect(calls).toContainEqual(['accounts:startSignIn', { id: 'two', cols: 80, rows: 24 }]);
  signIns.two = { signedIn: true, email: 'work@example.com' };
  tell('pty:exit:signIn:two', { exitCode: 0 });
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Signed in as work@example.com.'),
  );
  stop();
});

it('offers to sign in only where nobody is, and says each folder', async () => {
  accounts.push({ id: 'two', name: 'Work', configDir: '/home/me/.claude-work' });
  signIns.two = { signedIn: false, email: null };
  const stop = await show();
  await screen.findByText('Not signed in · ~/.claude-work');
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
  await screen.findByText(/^Not signed in/);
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
