import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bus, runInit } from '@renderer/platform';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { accountsModule, useAccounts } from '..';

const LISTED = [
  { id: 'default', name: 'Personal', configDir: null },
  { id: 'work', name: 'Work', configDir: '/c/work' },
];
const list = vi.fn();
const failed = { success: false, error: 'main went away' };
const names = () => useAccounts.getState().accounts.map((a) => a.name);

let stop: () => void;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  list.mockReset();
  useAccounts.setState({ accounts: [] });
  installWindow(makeElectronApiMock({ 'accounts:list': list }));
});
afterEach(() => {
  stop();
  resetWindow();
  vi.restoreAllMocks();
});

it('is empty until main answers, then the default account alone where the read failed', async () => {
  let answer!: (response: unknown) => void;
  list.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  stop = runInit(accountsModule.init);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(names()).toEqual([]);
  answer(failed);
  await vi.waitFor(() => expect(useAccounts.getState().accounts).toHaveLength(1));
  expect(useAccounts.getState().accounts[0]).toMatchObject({ id: 'default', configDir: null });
});

it('keeps the accounts it read before where a later read fails', async () => {
  list.mockResolvedValueOnce({ success: true, data: LISTED }).mockResolvedValue(failed);
  stop = runInit(accountsModule.init);
  await vi.waitFor(() => expect(names()).toEqual(['Personal', 'Work']));
  bus.emit('accounts:changed', { count: 2 });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(names()).toEqual(['Personal', 'Work']);
});
