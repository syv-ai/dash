// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { MainBranchNote } from '../MainBranchNote';

const show = (path: string, files: object[]) => {
  window.electronAPI = makeElectronApiMock({
    'git:getStatus': vi.fn(() => Promise.resolve({ success: true, data: { files } })),
  }) as unknown as typeof window.electronAPI;
  render(<MainBranchNote task={{ name: 'release prep', path } as Task} branch="rel-1a" />);
};

it('says what of the main task stays behind, once its changes are read', async () => {
  show('/w/dirty', [{}, {}]);
  expect(screen.getByText(/last commit on rel-1a/)).toBeTruthy();
  expect(await screen.findByText(/2 uncommitted changes in release prep stay there/)).toBeTruthy();
});
