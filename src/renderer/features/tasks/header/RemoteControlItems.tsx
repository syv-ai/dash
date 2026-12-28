import { Globe, Unplug } from 'lucide-react';
import { mayBeLinked, type RemoteControlState } from '@shared/pty';
import { request, toast } from '@renderer/platform';
import { DropdownMenuItem, DropdownMenuShortcut } from '@renderer/ui/primitives';
import type { TaskMenuFocus } from '../TaskMenuItems';

/**
 * Remote control in the header's More menu: open its dialog, and turn it off
 * while it is on or wanted, but not while it connects. A live link is disconnected in Claude Code's own
 * panel, which opens in the session, so the keyboard goes there.
 */
export function RemoteControlItems({
  taskId,
  state,
  onOpen,
  menuFocus,
}: {
  taskId: string;
  state: RemoteControlState | undefined;
  onOpen: () => void;
  menuFocus: TaskMenuFocus;
}) {
  const turnOff = () => {
    if (mayBeLinked(state)) menuFocus.focusTerminalOnClose();
    request('pty:disableRemoteControl', { taskId }).then(
      ({ panel, mayStillBeOn }) => {
        if (mayStillBeOn) {
          toast.warning('Remote control is off from the next session on', {
            description:
              'The session that runs may still have it on, or connect. Restart it to be sure.',
          });
        }
        if (!panel) return;
        toast.info('Choose Disconnect in the session', {
          description: "Claude Code's Remote Control panel is open in the task's session.",
        });
      },
      (err: unknown) => toast.failure("Remote control wasn't turned off", err),
    );
  };
  return (
    <>
      <DropdownMenuItem onSelect={onOpen}>
        <Globe size={13} strokeWidth={1.8} />
        Remote control
        {state && <DropdownMenuShortcut>{statusOf(state)}</DropdownMenuShortcut>}
      </DropdownMenuItem>
      {state && !state.connecting && (
        <DropdownMenuItem onSelect={turnOff}>
          <Unplug size={13} strokeWidth={1.8} />
          {mayBeLinked(state) ? 'Turn off remote control…' : 'Turn off remote control'}
        </DropdownMenuItem>
      )}
    </>
  );
}

function statusOf(state: RemoteControlState): string {
  if (state.url) return 'On';
  if (state.unknown) return 'Unknown';
  return state.connecting ? 'Connecting…' : 'Not connected';
}
