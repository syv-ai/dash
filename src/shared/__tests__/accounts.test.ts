import { expect, it } from 'vitest';
import { accountName, DEFAULT_ACCOUNT_ID } from '../accounts';

it('shows the first account as the main one until it is named, and every other name as it is', () => {
  expect(accountName({ id: DEFAULT_ACCOUNT_ID, name: 'Default' })).toBe('Main account');
  expect(accountName({ id: DEFAULT_ACCOUNT_ID, name: 'Personal' })).toBe('Personal');
  expect(accountName({ id: 'two', name: 'Default' })).toBe('Default');
});
