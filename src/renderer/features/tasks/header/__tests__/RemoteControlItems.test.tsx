// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { RemoteControlState } from '@shared/pty';
import { DropdownMenu, DropdownMenuContent } from '@renderer/ui/primitives';
import { toast } from '@renderer/platform';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { RemoteControlItems } from '../RemoteControlItems';

const disable = vi.fn(async () => ({
  success: true,
  data: { panel: false } as { panel: boolean; mayStillBeOn?: true },
}));
const focusTerminalOnClose = vi.fn();
beforeEach(() => {
  Object.assign(window, { electronAPI: withChannels({ 'pty:disableRemoteControl': disable }) });
});
afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(window, 'electronAPI');
});

const show = (state?: RemoteControlState) =>
  render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <RemoteControlItems
          taskId="t1"
          state={state}
          onOpen={() => {}}
          menuFocus={{ focusTerminalOnClose, onCloseAutoFocus: () => {} }}
        />
      </DropdownMenuContent>
    </DropdownMenu>,
  );

it('offers no turn-off for a task that neither has nor wants it', () => {
  show();
  expect(screen.queryByText(/Turn off/)).toBeNull();
});

it('turns it off while it is wanted and not connected, leaving the keyboard where it was', () => {
  show({ url: null });
  expect(screen.getByText('Not connected')).toBeTruthy();
  fireEvent.click(screen.getByText('Turn off remote control'));
  expect(disable).toHaveBeenCalledWith({ taskId: 't1' });
  expect(focusTerminalOnClose).not.toHaveBeenCalled();
});

it('says it is connecting, and offers no turn-off until it is', () => {
  show({ url: null, connecting: true });
  expect(screen.getByText('Connecting…')).toBeTruthy();
  expect(screen.queryByText(/Turn off/)).toBeNull();
});

it('takes the keyboard to the terminal for a live link, where its session disconnects it', () => {
  show({ url: 'https://claude.ai/code/session_x' });
  fireEvent.click(screen.getByText('Turn off remote control…'));
  expect(disable).toHaveBeenCalledWith({ taskId: 't1' });
  expect(focusTerminalOnClose).toHaveBeenCalled();
});

it('claims nothing of a link Dash can no longer read, and takes the keyboard to the terminal to end it', () => {
  show({ url: null, unknown: true });
  expect(screen.getByText('Unknown')).toBeTruthy();
  fireEvent.click(screen.getByText('Turn off remote control…'));
  expect(disable).toHaveBeenCalledWith({ taskId: 't1' });
  expect(focusTerminalOnClose).toHaveBeenCalled();
});

it('says it is off from the next session on, not that turning it off failed, when the one that runs can’t be told', async () => {
  const warning = vi.spyOn(toast, 'warning').mockReturnValue('');
  const failure = vi.spyOn(toast, 'failure').mockReturnValue('');
  disable.mockResolvedValueOnce({ success: true, data: { panel: false, mayStillBeOn: true } });
  show({ url: null });
  fireEvent.click(screen.getByText('Turn off remote control'));
  await vi.waitFor(() =>
    expect(warning).toHaveBeenCalledWith('Remote control is off from the next session on', {
      description: expect.stringContaining('may still have it on'),
    }),
  );
  expect(failure).not.toHaveBeenCalled();
});
