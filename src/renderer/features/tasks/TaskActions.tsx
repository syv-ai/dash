import type { ComponentProps } from 'react';
import { Power, MoreHorizontal } from 'lucide-react';
import type { ActivityState } from '@shared/activity';
import { IconButton } from '@renderer/ui/components';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@renderer/ui/primitives';
import { TaskMenuItems, useTaskMenuFocus } from './TaskMenuItems';

interface TaskActionsProps {
  taskId: string;
  /** The task's activity state; "Put to sleep" shows only while it is live. */
  activityState?: ActivityState;
  onOpenIde: () => void;
  onClose: () => void;
  onSettings: () => void;
  onArchive: () => void;
  onDelete: () => void;
  /** So a hover-revealed parent stays visible while the menu is up. */
  onMenuOpenChange?: (open: boolean) => void;
}

/** A session the power button can put to sleep: present and not already asleep. */
export function hasLiveSession(state: ActivityState | undefined): boolean {
  return !!state && state !== 'stopped';
}

/** The one-click "Put to sleep" button, shown only while the session is live.
 *  Stops propagation so it never selects the row it sits on. */
export function SleepTaskButton({
  activityState,
  onClose,
  variant,
}: Pick<TaskActionsProps, 'activityState' | 'onClose'> & {
  /** `IconButton`'s; the task card's reads in ink. */
  variant?: ComponentProps<typeof IconButton>['variant'];
}) {
  if (!hasLiveSession(activityState)) return null;
  return (
    <IconButton
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      title="Put to sleep"
      size="sm"
      variant={variant}
    >
      <Power size={12} strokeWidth={1.8} />
    </IconButton>
  );
}

/** A task card's toolbar: "Put to sleep" plus a "…" menu. Every control stops
 *  propagation so it never triggers the card's own select handler. Parents own the
 *  positioning and hover-reveal; this renders just the row. */
export function TaskActions({
  taskId,
  activityState,
  onOpenIde,
  onClose,
  onSettings,
  onArchive,
  onDelete,
  onMenuOpenChange,
}: TaskActionsProps) {
  const menuFocus = useTaskMenuFocus();
  return (
    <div className="flex items-center gap-0.5">
      <SleepTaskButton activityState={activityState} onClose={onClose} />
      <DropdownMenu onOpenChange={onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <IconButton onClick={(e) => e.stopPropagation()} title="More actions" size="sm">
            <MoreHorizontal size={12} strokeWidth={1.8} />
          </IconButton>
        </DropdownMenuTrigger>
        {/* Items render in a portal, but React events still bubble through the
            tree to the card's onClick — stop them here. */}
        <DropdownMenuContent
          align="end"
          className="min-w-36"
          onClick={(e) => e.stopPropagation()}
          onCloseAutoFocus={menuFocus.onCloseAutoFocus}
        >
          <TaskMenuItems
            menuFocus={menuFocus}
            taskId={taskId}
            onOpenIde={onOpenIde}
            onSettings={onSettings}
            onArchive={onArchive}
            onDelete={onDelete}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
