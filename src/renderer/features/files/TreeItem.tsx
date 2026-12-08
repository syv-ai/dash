import * as React from 'react';
import {
  Bot,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Copy,
  FileText,
  FolderOpen,
  Link2,
  MessageSquare,
} from 'lucide-react';
import { cn, plural } from '@renderer/lib';
import {
  Badge,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
  type ContextMenuEntry,
  Button,
  Tooltip,
} from '@renderer/ui/primitives';
import { CharColumn, HoverSwapSlot, ListRow, type LIST_ROW_PX } from '@renderer/ui/components';
import { CopyButton, LineStats, TreeRow, type TreeRowContext } from '@renderer/ui/blocks';
import { IdeIcon } from '@renderer/features/ide/views';
import { openInIde, usePreferredIde } from '@renderer/features/ide';
import { absolutePath } from './fileRef';
import { copyText, revealInFolder, revealLabel } from '@renderer/platform';
import type { OpenOptions } from './openOptions';
import type { DiffCommentKind } from '@shared/diffComments';
import type { FileChangeStatus } from '@shared/git';
import {
  isChanged,
  rowColumns,
  type FileBadges,
  type ItemRow,
  type TreeColumns,
  type TreeRow as FileTreeRow,
} from './model';

/** Every file tree's row size: its height is `LIST_ROW_PX[FILE_ROW]`. */
export const FILE_ROW: keyof typeof LIST_ROW_PX = 'xs';

const STATUS_LETTER: Record<FileChangeStatus, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflicted: 'C',
  ignored: 'I',
};

export interface TreeItemProps {
  row: ItemRow;
  /** From `Tree`: the row's node, selection, tab stop and focus wiring. */
  ctx: TreeRowContext;
  cwd: string;
  cols: TreeColumns;
  /** Shown quietly: a PR's viewed file. */
  quiet: boolean;
  badges: FileBadges | undefined;
  /** Hover actions; null: the default (copy the relative path). */
  actions: React.ReactNode;
  /** Space: the row's own toggle (Files' stage); absent, Space opens it. */
  onSpace?: () => void;
  canOpenToSide: boolean;
  /** A file: open it (a click previews, ⌥ to the side). A folder: toggle. */
  onActivate: (opts?: OpenOptions) => void;
  /** Open one of a file's notes in the editor (its badge opens the first);
   *  absent: the badge only counts. */
  onOpenComment?: (path: string, commentId: string) => void;
}

/** A file row's Enter pins the file and takes the keyboard into it; a click (or Space) previews it, ⌥ to the side. */
const fileOpen = (e: React.MouseEvent | React.KeyboardEvent): OpenOptions =>
  'key' in e && e.key === 'Enter' ? { focus: true } : { toSide: e.altKey, preview: true };

/** A file tree's row (a `TreeRow`): its name, line and status columns,
 *  badges, hover actions and right-click menu. Everything a file tree varies
 *  comes in as `actions` (and `badges`). */
export function TreeItem({
  row,
  ctx,
  cwd,
  cols,
  quiet,
  badges,
  actions,
  onSpace,
  canOpenToSide,
  onActivate,
  onOpenComment,
}: TreeItemProps) {
  const folder = row.kind === 'folder';
  const path = folder ? row.folder.path : row.file.path;
  const values = rowValues(row, cols, badges);
  // A file starts where its level's chevrons do, so a root file never reads as
  // nested under the folder above it: no leading slot.
  const item = (
    <TreeRow
      ctx={ctx}
      size={FILE_ROW}
      dimmed={quiet}
      faint={folder ? row.folder.ignored : row.file.ignored}
      changed={isChanged(row)}
      title={folder ? undefined : path}
      className="group/swap relative cursor-pointer"
      onActivate={(e) => onActivate(folder ? undefined : fileOpen(e))}
      onSpace={onSpace}
      onDoubleClick={folder ? undefined : () => onActivate()}
      trailing={
        <>
          {values && (
            <Badges path={path} cols={values.cols} badges={badges} onOpenComment={onOpenComment} />
          )}
          <HoverSwapSlot
            rest={values && <Values values={values} badges={badges} />}
            actions={
              actions ?? <CopyButton text={path} title="Copy relative path" description={path} />
            }
          />
        </>
      }
    >
      {folder ? row.name : row.file.name}
    </TreeRow>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{item}</ContextMenuTrigger>
      <ContextMenuContent>
        <PathMenu
          cwd={cwd}
          path={path}
          head={
            folder
              ? [
                  row.open
                    ? { label: 'Collapse', icon: ChevronsDownUp, onSelect: () => onActivate() }
                    : { label: 'Expand', icon: ChevronsUpDown, onSelect: () => onActivate() },
                ]
              : [
                  // A menu open is deliberate: it keeps its tab (a click only previews).
                  { label: 'Open', icon: FileText, onSelect: () => onActivate() },
                  canOpenToSide && {
                    label: 'Open in new pane',
                    icon: Columns2,
                    onSelect: () => onActivate({ toSide: true }),
                  },
                ]
          }
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A lazy folder's state in place of its rows: reading, empty, or why not,
 *  under the folder's name. */
export function TreeNote({ row }: { row: Extract<FileTreeRow, { kind: 'note' }> }) {
  return (
    <ListRow
      as="div"
      size={FILE_ROW}
      role="presentation"
      dimmed
      indent={row.depth}
      title={row.failed ? row.text : undefined}
      className="cursor-default"
    >
      {row.text}
    </ListRow>
  );
}

/** What a row shows in its columns: its lines (a folder's while closed),
 *  its status letter, and which of the tree's columns it fills
 *  (`rowColumns`); null: none. */
function rowValues(row: ItemRow, treeCols: TreeColumns, badges: FileBadges | undefined) {
  let add = 0;
  let del = 0;
  let status: string | null = null;
  if (row.kind === 'file') {
    const c = row.file.change;
    if (c) {
      add = c.additions;
      del = c.deletions;
      status = STATUS_LETTER[c.status];
    }
  } else {
    // A new folder reads as new, as its files do.
    if (row.folder.untracked) status = STATUS_LETTER.untracked;
    if (!row.open) {
      const t = row.folder.tally;
      // New files count too, so the folders sum to the tree's total.
      add = t.add + t.untrackedAdd;
      del = t.del;
    }
  }
  const cols = rowColumns(treeCols, {
    threads: !!badges?.threads,
    comments: !!badges?.comments,
    add: add > 0,
    del: del > 0,
    status: !!status,
    viewed: !!badges?.viewed,
  });
  return cols && { cols, add, del, status };
}

/** The row's badges, each as wide as the tree's widest: the PR's threads and
 *  your notes or comments. They stay on hover (they aren't values the row's
 *  actions stand in for), and your notes' badge opens the first. */
function Badges({
  path,
  cols,
  badges,
  onOpenComment,
}: {
  path: string;
  cols: TreeColumns;
  badges: FileBadges | undefined;
  onOpenComment?: (path: string, commentId: string) => void;
}) {
  if (!cols.threads && !cols.comments) return null;
  const first = badges?.firstComment;
  return (
    <span className="flex items-center gap-1.5 text-xs">
      {cols.threads && (
        <span className="flex w-4.5 justify-end">
          {!!badges?.threads && <ThreadBadge count={badges.threads} />}
        </span>
      )}
      {cols.comments && (
        <span className="flex min-w-4.5 justify-end">
          {!!badges?.comments && (
            <CommentBadge
              count={badges.comments}
              kind={badges.commentKind ?? 'comment'}
              onOpen={first && onOpenComment ? () => onOpenComment(path, first) : undefined}
            />
          )}
        </span>
      )}
    </span>
  );
}

/** The row's values at rest, each as wide as the tree's widest value. A folder
 *  shows no count of its changes: its lines say as much, and the counts
 *  crowded the column. */
function Values({
  values: { cols, add, del, status },
  badges,
}: {
  values: NonNullable<ReturnType<typeof rowValues>>;
  badges: FileBadges | undefined;
}) {
  const lines = cols.add > 0 || cols.del > 0;
  if (!lines && !cols.status && !cols.viewed) return null;
  return (
    // The counts are one group and the file's marks another: a wider gap
    // between the two than inside either.
    <span className="flex items-center gap-3 text-xs">
      {lines && <LineStats add={add} del={del} columns={{ add: cols.add, del: cols.del }} />}
      <span className="flex items-center gap-1.5">
        {cols.status && (
          <CharColumn chars={1} align="center">
            {status && badges?.staged ? (
              <StagedLetter staged={badges.staged} letter={status} />
            ) : (
              status
            )}
          </CharColumn>
        )}
        {cols.viewed && (
          <span className="flex w-3.5 justify-center">
            {badges?.viewed && <Check size={12} strokeWidth={1.8} aria-label="Viewed" />}
          </span>
        )}
      </span>
    </span>
  );
}

/** A whole tree's staged file (it has no Staged section to say so): its
 *  letter in a quiet box, filled when every change is staged, outlined when
 *  some are. The box overhangs the 1ch column, so the columns stay put. */
function StagedLetter({ staged, letter }: { staged: true | 'mixed'; letter: React.ReactNode }) {
  const label = staged === true ? 'Staged' : 'Partly staged';
  return (
    <Tooltip content={label}>
      <span aria-label={label} className="relative inline-block">
        <span
          aria-hidden
          className={cn(
            'absolute -inset-x-0.75 -inset-y-px rounded-sm',
            staged === true ? 'bg-ink/12' : 'ring-1 ring-ink-3 ring-inset',
          )}
        />
        <span className="relative">{letter}</span>
      </span>
    </Tooltip>
  );
}

/** The PR's unresolved threads on a file: outlined, apart from yours. */
function ThreadBadge({ count }: { count: number }) {
  const label = plural(count, 'unresolved thread');
  return (
    <Tooltip content={label}>
      <span aria-label={label} className="flex">
        <Badge size="sm" tone="outline">
          {count}
        </Badge>
      </span>
    </Tooltip>
  );
}

/** Your notes (or a PR's draft comments) on a file needing attention: their
 *  icon, as the editor's gutter shows them, and how many. With `onOpen`, a
 *  button that opens the first. */
function CommentBadge({
  count,
  kind,
  onOpen,
}: {
  count: number;
  kind: DiffCommentKind;
  onOpen?: () => void;
}) {
  const label = plural(count, kind);
  const Icon = kind === 'note' ? Bot : MessageSquare;
  const content = (
    <>
      <Icon size={14} strokeWidth={1.8} className="text-icon" />
      <span className="tabular-nums">{count}</span>
    </>
  );
  return (
    <Tooltip content={label}>
      {onOpen ? (
        <Button
          variant="ghost"
          size="xs"
          aria-label={`${label}: open the first`}
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          // The row's own keys (Enter opens it, Space its toggle) stay off
          // the button's.
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {content}
        </Button>
      ) : (
        <span aria-label={label} className="flex items-center gap-0.5 px-1">
          {content}
        </span>
      )}
    </Tooltip>
  );
}

/**
 * A row's right-click menu: what the row itself does (`head`: a file's Open,
 * a folder's Expand), then what any path offers: copy it, reveal it, open it
 * in the IDE. It mounts only while open, so the rows don't each subscribe to
 * the IDE setting.
 */
function PathMenu({
  cwd,
  path,
  head,
}: {
  cwd: string;
  path: string;
  head: readonly ContextMenuEntry[];
}) {
  const abs = absolutePath(cwd, path);
  const { ideId, openLabel } = usePreferredIde();
  return (
    <ContextMenuItems
      items={[
        ...head,
        'separator',
        { label: 'Copy path', icon: Link2, onSelect: () => copyText(abs, 'path') },
        {
          label: 'Copy relative path',
          icon: Copy,
          onSelect: () => copyText(path, 'relative path'),
        },
        'separator',
        { label: revealLabel(), icon: FolderOpen, onSelect: () => revealInFolder(abs) },
        {
          label: openLabel,
          icon: (
            <span className="inline-flex size-3.5 items-center justify-center">
              <IdeIcon ideId={ideId} size={14} />
            </span>
          ),
          onSelect: () => void openInIde(abs),
        },
      ]}
    />
  );
}
