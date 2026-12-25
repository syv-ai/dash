// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { AppearanceTab } from '../AppearanceTab';

it('counts a sidebar tab hidden for every task', async () => {
  const capture = vi.fn(() => Promise.resolve({ success: true }));
  window.electronAPI = makeElectronApiMock({
    'telemetry:capture': capture,
  }) as unknown as typeof window.electronAPI;
  render(<AppearanceTab />);
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'PRs tab' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: 'Hide' }));
  expect(capture.mock.calls).toEqual([['sidebar_tab_hidden', { tab: 'prs', level: 'app' }]]);
});
