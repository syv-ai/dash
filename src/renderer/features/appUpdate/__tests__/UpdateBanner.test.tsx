// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import { useAppUpdate } from '../store';
import { UpdateBanner } from '../UpdateBanner';

const older = { version: '0.35.0', includes: [] };
const newer = { version: '0.36.0', includes: ['0.35.0'] };

const show = (over: Partial<AutoUpdateStatus>) =>
  act(() =>
    useAppUpdate.setState({
      status: {
        state: 'ready',
        newest: older,
        installable: older,
        failed: null,
        staging: false,
        percent: null,
        lastCheckAt: null,
        checkStartedAt: null,
        lastError: null,
        initialized: true,
        ...over,
      },
    }),
  );

beforeEach(() => {
  useAppUpdate.setState({ status: null, dismissedVersion: null });
  render(<UpdateBanner />);
});

it('closed for one version, shows again for the newer one, with what it includes', () => {
  show({});
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByText('v0.35.0 is ready.')).toBeNull();
  show({ newest: newer, installable: newer });
  expect(screen.getByText('v0.36.0 is ready.')).toBeTruthy();
  expect(screen.getByText('Includes 0.35.0')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Restart to update' })).toBeTruthy();
});

it('names the older update a restart installs while the newer downloads, and offers none without it', () => {
  show({ state: 'downloading', newest: newer, percent: 40 });
  expect(screen.getByRole('progressbar', { name: 'Downloading v0.36.0' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Restart into v0.35.0' })).toBeTruthy();
  show({ state: 'downloading', newest: newer, installable: null, percent: 100 });
  expect(screen.queryByRole('button')).toBeNull();
});

it('offers another try at an update that failed, as Dash may not try again by itself', () => {
  const check = vi.fn(async () => {});
  act(() => useAppUpdate.setState({ check }));
  show({
    state: 'available',
    newest: newer,
    installable: null,
    failed: { version: '0.36.0', error: 'not authorized', staging: true },
  });
  expect(screen.getByText('v0.36.0 could not be installed.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(check).toHaveBeenCalledTimes(1);
});
