// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GitStatus } from '@shared/git';
import { chord } from '@shared/keyChord';
import { chordKeys } from '@renderer/lib';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { commands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { inspectorCommands } from '../commands';
import type { SidebarView } from '../sidebarViews';
import { TaskRail } from '../TaskRail';

const AHEAD: GitStatus = {
  branch: 'feat',
  headSha: 'abc',
  hasUpstream: true,
  upstream: { remote: 'origin', branch: 'feat' },
  ahead: 2,
  behind: 0,
  files: [],
};
const KEYS = chordKeys(chord('Meta+Alt+h')).join('');

let unregister: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  window.electronAPI = makeElectronApiMock() as unknown as typeof window.electronAPI;
  unregister = commands.register(inspectorCommands);
  useSettings.setState({ keybindings: { 'view.history': ['Meta+Alt+h'] } });
});
afterEach(() => {
  unregister();
  useSettings.setState({ keybindings: {} });
  vi.useRealTimers();
});

/** The ahead count's tooltip, on a rail beside a sidebar with these tabs. */
async function syncTooltip(tabs: SidebarView[]) {
  render(<TaskRail taskId="t1" status={AHEAD} prs={null} tabs={tabs} onShow={() => {}} />);
  fireEvent.pointerMove(screen.getByRole('button', { name: /show History$/ }));
  await act(() => vi.advanceTimersByTimeAsync(2000));
  return screen.getByRole('tooltip').textContent;
}

it("names History's key by the ahead count only while its tab, and so its command, is there", async () => {
  expect(await syncTooltip(['files', 'history'])).toContain(KEYS);
});

it('names no key for a hidden History, which the count still leads to', async () => {
  const text = await syncTooltip(['files']);
  expect(text).toContain('Click to show History.');
  expect(text).not.toContain(KEYS);
});
