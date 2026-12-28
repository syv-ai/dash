import { Globe } from 'lucide-react';
import type { RemoteControlState } from '@shared/pty';
import { IconButton } from '@renderer/ui/components';

/**
 * The task header's mark for a session reachable through remote control: the
 * task row's Globe, in `state-idle` green as a live link (docs/styling.md).
 * Wanted but not connected, or connecting, it is a plain icon. Pressed, it opens the
 * remote-control dialog: the link's code and copy, or turning it on again.
 */
export function RemoteControlMark({
  state,
  onOpen,
}: {
  state: RemoteControlState;
  onOpen: () => void;
}) {
  if (!state.url) {
    return (
      <IconButton {...unlinkedText(state)} onClick={onOpen}>
        <Globe size={14} strokeWidth={1.8} />
      </IconButton>
    );
  }
  return (
    <IconButton title="Remote control on" description={state.url} onClick={onOpen}>
      <Globe size={14} strokeWidth={1.8} className="text-state-idle" />
    </IconButton>
  );
}

function unlinkedText(state: RemoteControlState): { title: string; description?: string } {
  if (state.connecting) return { title: 'Remote control connecting' };
  if (state.unknown) {
    return {
      title: 'Remote control may be on',
      description: "Dash can't read whether it is still connected.",
    };
  }
  return { title: 'Remote control not connected', description: 'Press to turn it on again.' };
}
