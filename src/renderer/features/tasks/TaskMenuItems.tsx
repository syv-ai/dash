import { useMemo, useRef } from 'react';
import {
  Settings,
  Archive,
  Trash2,
  AtSign,
  Brain,
  Star,
  FolderOpen,
  GitBranch,
  Link2,
  Flame,
  RotateCcw,
} from 'lucide-react';
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@renderer/ui/primitives';
import { IdeIcon } from '@renderer/features/ide/views';
import { usePreferredIde } from '@renderer/features/ide';
import { copyTaskMessageAddress } from '@renderer/features/control';
import type { Task } from '@shared/types';
import { isOrchestratorTask } from '@shared/orchestrator';
import { useProjects, selectTaskById } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useTaskBranch } from '@renderer/features/git';
import { copyText, revealInFolder, revealLabel } from '@renderer/platform';
import { showTaskMemory } from '@renderer/features/memory';
import { applySessionSetting } from './applySessionSetting';
import { ConversationItem } from './ConversationItem';
import { MainTaskItems } from './MainTaskItems';
import type { MenuParts, TaskMenuParts } from './menuParts';
import { useBypassAvailability } from './resources';
import { TaskAccountItem } from './TaskAccountItem';
import { canRestartSession, restartSession } from './restartSession';
import { focus } from '@renderer/state/keyboard';

/** What the favourite toggle says. */
const favoriteLabel = (favorite: boolean) =>
  favorite ? 'Remove from favourites' : 'Add to favourites';

/** One task menu's focus as it closes (`useTaskMenuFocus`). */
export interface TaskMenuFocus {
  /** After an item that leaves the user where they were: focus goes to the
   *  active task's Claude Code prompt as the menu closes. */
  focusTerminalOnClose: () => void;
  /** The menu content's onCloseAutoFocus. */
  onCloseAutoFocus: (e: Event) => void;
}

/**
 * A task menu's focus as it closes: back on its trigger, or on the active
 * task's Claude Code prompt after an item asked for it. Held per menu, so one
 * menu's ask never lands on another's close.
 */
export function useTaskMenuFocus(): TaskMenuFocus {
  const toTerminal = useRef(false);
  return useMemo(
    () => ({
      focusTerminalOnClose: () => {
        toTerminal.current = true;
      },
      onCloseAutoFocus: (e: Event) => {
        if (!toTerminal.current) return;
        toTerminal.current = false;
        // Kept from the trigger only where the prompt took it.
        if (focus.to('agent')) e.preventDefault();
      },
    }),
    [],
  );
}

/** Copy the branch the task is on now (`useTaskBranch`), not the one it was
 *  made on; none for a plain folder's task. */
function CopyBranchItem({ task, Item }: { task: Task; Item: MenuParts['Item'] }) {
  const branch = useTaskBranch(task);
  if (!branch) return null;
  return (
    <Item onSelect={() => copyText(branch, 'branch')}>
      <GitBranch size={13} strokeWidth={1.8} />
      Copy branch
    </Item>
  );
}

const DROPDOWN_PARTS: TaskMenuParts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
};

export interface TaskMenuHandlers {
  taskId: string;
  onOpenIde: () => void;
  onSettings: () => void;
  onArchive: () => void;
  onDelete: () => void;
  /** The menu's focus as it closes, from `useTaskMenuFocus`. */
  menuFocus: TaskMenuFocus;
  /** Defaults to the dropdown's. */
  parts?: TaskMenuParts;
}

/**
 * The items every task menu shows (the cards' "…", the header's, the lists'
 * right-click), so they can't drift apart; a menu adds its extras around it.
 */
export function TaskMenuItems({
  taskId,
  onOpenIde,
  onSettings,
  onArchive,
  onDelete,
  menuFocus,
  parts = DROPDOWN_PARTS,
}: TaskMenuHandlers) {
  const { Item, Separator } = parts;
  const { ideId, openLabel } = usePreferredIde();
  const task = useProjects((s) => selectTaskById(s, taskId));
  const setFavorite = useProjects((s) => s.setFavorite);
  const archiving = useProjects((s) => !!s.archivingTaskIds[taskId]);
  const activityState = useRuntime((s) => s.taskActivity[taskId]?.state);
  // Dash's own task: no list to favour it in, and it can't be archived or deleted.
  const builtin = isOrchestratorTask(taskId);
  // Read as the menu opens. While unknown, or when a setting turns it off,
  // the item stays out: Task settings shows it off with the reason.
  const bypass = useBypassAvailability(task ? { taskId: task.id } : null);
  const canSwitchToYolo =
    !!task && task.permissionMode !== 'bypassPermissions' && !!bypass?.available;
  return (
    <>
      {task && !builtin && (
        <>
          <Item onSelect={() => void setFavorite(task, !task.favorite)}>
            <Star size={13} strokeWidth={1.8} />
            {favoriteLabel(task.favorite)}
          </Item>
          <Separator />
          <MainTaskItems task={task} Item={Item} />
          <Separator />
        </>
      )}
      <Item onSelect={onOpenIde}>
        <span className="inline-flex w-3.25 justify-center text-icon">
          <IdeIcon ideId={ideId} />
        </span>
        {openLabel}
      </Item>
      {task && (
        <>
          <Item onSelect={() => revealInFolder(task.path)}>
            <FolderOpen size={13} strokeWidth={1.8} />
            {revealLabel()}
          </Item>
          <CopyBranchItem task={task} Item={Item} />
          <Item onSelect={() => copyText(task.path, 'path')}>
            <Link2 size={13} strokeWidth={1.8} />
            Copy path
          </Item>
        </>
      )}
      <Separator />
      {task && !builtin && <ConversationItem task={task} Item={Item} />}
      {task && <TaskAccountItem task={task} parts={parts} />}
      <Item onSelect={onSettings}>
        <Settings size={13} strokeWidth={1.8} />
        Task settings
      </Item>
      {canSwitchToYolo && (
        <Item
          onSelect={() =>
            void applySessionSetting(task, { setting: 'permissionMode', to: 'bypassPermissions' })
          }
        >
          <Flame size={13} strokeWidth={1.8} />
          Switch to Yolo…
        </Item>
      )}
      {task && canRestartSession(task, activityState) && (
        <Item onSelect={() => void restartSession(taskId)}>
          <RotateCcw size={13} strokeWidth={1.8} />
          Restart session
        </Item>
      )}
      <Item
        onSelect={() => {
          menuFocus.focusTerminalOnClose();
          void copyTaskMessageAddress(taskId);
        }}
      >
        <AtSign size={13} strokeWidth={1.8} />
        Copy message address
      </Item>
      {task && (
        <Item onSelect={() => showTaskMemory(taskId)}>
          <Brain size={13} strokeWidth={1.8} />
          Memories
        </Item>
      )}
      {!builtin && (
        <>
          <Separator />
          <Item onSelect={onArchive} disabled={archiving}>
            <Archive size={13} strokeWidth={1.8} />
            {archiving ? 'Archiving…' : 'Archive'}
          </Item>
          <Separator />
          <Item onSelect={onDelete} variant="destructive">
            <Trash2 size={13} strokeWidth={1.8} />
            Delete
          </Item>
        </>
      )}
    </>
  );
}
