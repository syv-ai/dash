import { Globe } from 'lucide-react';
import type { RemoteControlState } from '@shared/pty';
import { IconButton } from '@renderer/ui/components';

/**
 * The task header's mark for a session reachable through remote control: the
 * task row's Globe, in `state-idle` green as a live link (docs/styling.md).
 * Pressed, it opens the remote-control dialog, the link's code and copy.
 */
export function RemoteControlMark({
  state,
  onOpen,
}: {
  state: RemoteControlState;
  onOpen: () => void;
}) {
  return (
    <IconButton title="Remote control on" description={state.url} onClick={onOpen}>
      <Globe size={14} strokeWidth={1.8} className="text-state-idle" />
    </IconButton>
  );
}
