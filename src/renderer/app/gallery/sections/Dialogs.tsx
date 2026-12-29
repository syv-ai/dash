import * as React from 'react';
import type { Task } from '@shared/types';
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Textarea,
  useModalClose,
} from '@renderer/ui/primitives';
import {
  ConfirmModal,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Field,
  SwitchField,
} from '@renderer/ui/blocks';
import { MovableSlot, useMovable } from '@renderer/ui/components';
import { useDomEvent } from '@renderer/ui/hooks';
import { DeleteTaskModal } from '@renderer/features/tasks/views';
import { confirm, confirmWith, toast } from '@renderer/platform';
import { Section } from '../GalleryParts';

/** A worktree task to delete: its branch is not Dash's, so no remote is asked for. */
const DELETE_TASK: Task = {
  id: 'gallery-delete',
  projectId: 'gallery',
  name: 'Theme the scrollbars',
  branch: 'theme-scrollbars',
  path: '/repos/dash/.claude/worktrees/theme-scrollbars',
  useWorktree: true,
  permissionMode: 'default',
  model: 'default',
  branchCreatedByDash: false,
  linkedItems: null,
  contextPrompt: null,
  pendingPrompt: null,
  previousPath: null,
  jobId: null,
  sessionId: null,
  sessionHome: null,
  sessionStoppedAt: null,
  archivedAt: null,
  dashAccess: false,
  extraArgs: null,
  addDirs: [],
  effort: null,
  agent: null,
  env: {},
  denyInsteadOfPrompting: false,
  parentTaskId: null,
  createdByTaskId: null,
  favorite: false,
  protected: false,
  sidebarTabs: {},
  showConversation: null,
  sortOrder: 0,
  tokensBackfilledAt: null,
  createdAt: '2026-11-29T00:00:00Z',
  updatedAt: '2026-11-29T00:00:00Z',
};

/** How long the gallery's delete runs: long enough to press keys while it does. */
const DELETE_MS = 1500;

declare global {
  interface WindowEventMap {
    /** The smoke run's: the delete fixture shows its other task. */
    'gallery:switch-delete-task': Event;
  }
}

/** Another worktree task, for the delete dialog to switch to. */
const DELETE_OTHER_TASK: Task = {
  ...DELETE_TASK,
  id: 'gallery-delete-other',
  name: 'Shell starts slowly',
  branch: 'shell-start',
  path: '/repos/dash/.claude/worktrees/shell-start',
};

/**
 * A live dialog with one of each thing its behaviours concern: a popover, a
 * field that owns Esc, a hold on closing, a dialog and a confirm over it, a
 * toast, a `Movable` whose portal sits outside the dialog; and beside it a
 * select whose pick asks the app's `confirm()` (a restart), and an app link's
 * `confirmWith()` with a checkbox. The smoke run's dialog checks
 * (scripts/smoke/dialogs.mjs, confirmCheckbox.mjs) drive it by these labels
 * and read what happened from the log line.
 */
export function Dialogs() {
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [log, setLog] = React.useState<string[]>([]);
  const [effort, setEffort] = React.useState('high');
  const note = React.useCallback((what: string) => setLog((was) => [...was, what]), []);
  return (
    <Section title="Dialog">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open dialog
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary">
              Dialog menu
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom">
            <DropdownMenuItem onSelect={() => setOpen(true)}>Open from menu</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ContextMenu>
          {/* Focusable, as a tree row is: a right-click focuses it before the menu opens. */}
          <ContextMenuTrigger asChild>
            <div tabIndex={0} className="rounded-lg bg-hover px-3 py-1.5 text-sm text-ink-3">
              Dialog row
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItems
              items={[{ label: 'Open from context menu', onSelect: () => setOpen(true) }]}
            />
          </ContextMenuContent>
        </ContextMenu>
        <Select
          value={effort}
          onValueChange={(next) =>
            void confirm({
              message: 'Restart the session to switch?',
              confirmLabel: 'Restart',
            }).then((yes) => {
              note(yes ? 'restarted' : 'kept');
              if (yes) setEffort(next);
            })
          }
          aria-label="Effort"
          className="w-28"
          options={[
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' },
          ]}
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            void confirmWith({
              title: 'Open in Smoke App?',
              // Taller than the dialog's cap, so the message scrolls under a checkbox that stays.
              message: `dash-smoke://open/${'a-long-path-segment/'.repeat(160)}?ref=gallery`,
              confirmLabel: 'Open',
              checkbox: "Don't ask again for dash-smoke: links",
              focusCancel: true,
            }).then((answer) => note(`link ${JSON.stringify(answer)}`))
          }
        >
          Open app link
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDeleting(true)}>
          Delete task
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setLog([])}>
          Clear log
        </Button>
      </div>
      <p className="type-caption" data-gallery-log>
        {log.join(' · ') || 'Nothing yet'}
      </p>
      {deleting && <DeleteFixture note={note} onDone={() => setDeleting(false)} />}
      {open && (
        <DialogFixture
          note={note}
          onClose={() => {
            note('closed');
            setOpen(false);
          }}
        />
      )}
    </Section>
  );
}

/**
 * The delete-task dialog on a fake worktree task. A `gallery:switch-delete-task`
 * event on window swaps the task it shows, as the app's target can change while
 * the dialog is open (scripts/smoke/dialogs.mjs, race #220).
 */
function DeleteFixture({ note, onDone }: { note: (what: string) => void; onDone: () => void }) {
  const [task, setTask] = React.useState(DELETE_TASK);
  useDomEvent(window, 'gallery:switch-delete-task', () =>
    setTask((t) => (t === DELETE_TASK ? DELETE_OTHER_TASK : DELETE_TASK)),
  );
  return (
    <DeleteTaskModal
      task={task}
      onClose={() => {
        note('delete closed');
        onDone();
      }}
      // As the app's: the delete runs, then the dialog goes.
      onConfirm={async (_task, options) => {
        await new Promise((resolve) => setTimeout(resolve, DELETE_MS));
        note(`deleted ${JSON.stringify(options)}`);
        onDone();
      }}
    />
  );
}

function DialogFixture({ note, onClose }: { note: (what: string) => void; onClose: () => void }) {
  const [held, setHeld] = React.useState(false);
  const [nested, setNested] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const moved = useMovable(
    <Button size="sm" variant="secondary" onClick={() => note('movable')}>
      Moved button
    </Button>,
  );
  return (
    <>
      {moved.portal}
      <Dialog
        size="md"
        onClose={onClose}
        canClose={() => {
          note('asked');
          return !held;
        }}
      >
        <DialogHeader title="Dialog behaviours" />
        <DialogBody>
          <SwitchField label="Hold open" checked={held} onCheckedChange={setHeld} />
          <Field label="Owns Esc">
            <Input data-owns-escape="true" aria-label="Owns Esc" />
          </Field>
          <Field label="Comment">
            <Textarea data-diff-comment-input="true" aria-label="Comment" rows={2} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="secondary">
                  Open popover
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <p className="type-body p-3">A popover in a dialog</p>
              </PopoverContent>
            </Popover>
            <Button size="sm" variant="secondary" onClick={() => setNested(true)}>
              Open nested
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
              Ask
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                toast.error('Fixture failed', {
                  action: { label: 'Copy', onClick: () => note('copied') },
                })
              }
            >
              Toast
            </Button>
            <MovableSlot host={moved.host} />
          </div>
        </DialogBody>
        <DialogFooter>
          <FixtureDone />
        </DialogFooter>
      </Dialog>
      {nested && (
        <Dialog
          size="sm"
          onClose={() => {
            note('nested closed');
            setNested(false);
          }}
        >
          <DialogHeader title="Nested dialog" />
          <DialogBody>
            <p className="type-body">Over the first.</p>
          </DialogBody>
        </Dialog>
      )}
      {asking && (
        <ConfirmModal
          title="Discard changes?"
          message="Unsaved edits are lost."
          confirmLabel="Discard"
          destructive
          onConfirm={() => note('confirmed')}
          onCancel={() => note('cancelled')}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/** Done, through the dialog's animated close. */
function FixtureDone() {
  const close = useModalClose();
  return <Button onClick={close}>Done</Button>;
}
