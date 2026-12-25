// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useRuntime } from '@renderer/state/runtime';
import { UsageTab } from '../UsageTab';

it('has a meter for each limit the account has, at 0% with no window running', () => {
  useRuntime.setState({ shownLimits: { sevenDay: null } });
  render(<UsageTab />);
  expect(screen.getByText('Weekly')).toBeTruthy();
  expect(screen.getByText('starts with the next message')).toBeTruthy();
  expect(screen.queryByText('5-hour')).toBeNull();
});
