import { Globe } from 'lucide-react';
import type { RemoteControlState } from '@shared/pty';
import { Badge, Tooltip } from '@renderer/ui/primitives';

/**
 * The task header's mark for a session reachable through remote control: the
 * task row's Globe, in `state-idle` green as a live link (docs/styling.md).
 * A label, not a control: the link and its code are the "Remote control" menu item's.
 */
export function RemoteControlMark({ state }: { state: RemoteControlState }) {
  return (
    <Tooltip
      content={{
        title: 'Remote control on',
        body: 'This session can be continued from your phone or another browser.',
        lines: [{ label: 'Link', value: state.url }],
      }}
    >
      {/* Focusable, so the keyboard reaches its tooltip. */}
      <Badge role="img" aria-label="Remote control on" tone="bare" size="icon" tabIndex={0}>
        <Globe size={14} strokeWidth={1.8} className="text-state-idle" />
      </Badge>
    </Tooltip>
  );
}
