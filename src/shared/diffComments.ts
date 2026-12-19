import { isPrScope } from './prScope';
import type { PrReviewThread } from './pr';

/** A persisted annotation on a working-tree file in the diff editor, on
 *  lines of it or on the file as a whole.
 *  Modal-session UX, but stored in SQLite so reopens restore prior state.
 *  Keyed by (taskId, filePath); `sent` is a per-comment flag that excludes
 *  the comment from the next prompt bundle by default. */
interface DiffCommentBase {
  id: string;
  taskId: string;
  filePath: string;
  text: string;
  sent: boolean;
  /** Diff state the anchor is meaningful against: 'live' (working/branch
   *  views share the working file), 'commit:<hash>' for a frozen commit, or
   *  'pr:<provider>:<n>' for a draft review comment on a PR. */
  viewScope: string;
  /** Which side of the diff the lines are on; always RIGHT outside PR drafts. */
  side: 'LEFT' | 'RIGHT';
  /** A PR draft reply: the remote thread it answers. Null for line comments. */
  replyTo: string | null;
  /** A PR line draft: the PR head commit its lines are in. Null for replies,
   *  outside PR scopes, and for drafts written before Dash recorded it. */
  commit: string | null;
  /** Who wrote it. An agent's draft becomes the user's once they edit its text. */
  author: 'user' | 'agent';
  /** A note is local, for the agent; a comment is a PR review draft that
   *  Submit posts. Only PR scopes hold comments. */
  kind: DiffCommentKind;
  /** Its version, which main counts (an updated_at can repeat within a
   *  millisecond): 1 when main first has it, one
   *  more with every write of it; 0 for one the editor has not sent yet. What
   *  a guarded write names. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** A comment's lines in its file: 1-based, inclusive. */
export interface DiffCommentLines {
  startLine: number;
  endLine: number;
}

/** On its file as a whole. */
export interface NoLines {
  startLine: null;
  endLine: null;
}

/** Where a comment sits: on lines, or on its file as a whole. */
export type DiffCommentAnchor = DiffCommentLines | NoLines;

export type LineComment = DiffCommentBase & DiffCommentLines;
export type FileComment = DiffCommentBase & NoLines;
export type DiffComment = LineComment | FileComment;

/** On its file as a whole, not on lines. */
export const isFileComment = <C extends DiffCommentAnchor>(c: C): c is C & NoLines =>
  c.startLine === null;

/** The line a comment on the whole file stands at wherever comments are put
 *  in line order: ahead of its file's first line. */
export const FILE_LINE = 0;

/** Where a comment sorts and stops among its file's: its first line, or
 *  `FILE_LINE` on the whole file. */
export const sortLine = (c: Pick<DiffCommentAnchor, 'startLine'>): number =>
  c.startLine ?? FILE_LINE;

/** On lines of its file. */
export const isOnLines = <C extends DiffCommentAnchor>(c: C): c is C & DiffCommentLines =>
  c.startLine !== null;

export type DiffCommentKind = 'note' | 'comment';

/** Payload for `diffComments:upsert` from the renderer. The handler stamps
 *  createdAt/updatedAt, counts the revision and reflects the row back as a
 *  full DiffComment. */
export type DiffCommentInput = DiffCommentInputBase & DiffCommentAnchor;

interface DiffCommentInputBase {
  id: string;
  taskId: string;
  filePath: string;
  text: string;
  sent: boolean;
  viewScope: string;
  side?: 'LEFT' | 'RIGHT';
  replyTo?: string | null;
  /** Defaults to 'note'. */
  kind?: DiffCommentKind;
  /** The PR head its lines are in; left out, it stays as it is. */
  commit?: string | null;
  /** Refuse the write (a CONFLICT) unless the row is still at this revision:
   *  the one the person started editing. */
  ifUnchangedSince?: number;
  /** The last revision a deleted row with this id reached (the person
   *  putting their deleted draft back): the row is written past it, so a
   *  revision read of the deleted row never passes for the new one. */
  afterRevision?: number;
}

/** A comment the edits of its file moved, as `diffComments:move` takes it
 *  when the file is saved: `from` the lines main has it at, `to` its lines in
 *  the saved file (null: the edits deleted them, and it goes with them). */
export interface DiffCommentMove {
  id: string;
  from: DiffCommentLines;
  to: DiffCommentLines | null;
}

/*
 * What a note, a comment and a reply are, and which of them each action may
 * touch. Main and renderer both ask here, so they can't disagree.
 *
 * - A note is local, for the agent working on the task; it never reaches a PR.
 * - A comment is a PR review comment, a draft until Submit posts it. Only a PR
 *   scope holds comments. Sending one to the agent doesn't take it off the PR.
 * - A reply is a comment that answers a PR thread instead of sitting on lines.
 */

type Kinded = { kind?: DiffCommentKind };
type Scoped = { viewScope: string };

/** Just the lines of a comment, or of anything on lines. */
export const linesOf = ({ startLine, endLine }: DiffCommentLines): DiffCommentLines => ({
  startLine,
  endLine,
});

/** Just where a comment sits: its lines, or none. */
export const anchorOf = (c: DiffCommentAnchor): DiffCommentAnchor =>
  isOnLines(c) ? linesOf(c) : { startLine: null, endLine: null };

export const sameLines = (a: DiffCommentLines, b: DiffCommentLines): boolean =>
  a.startLine === b.startLine && a.endLine === b.endLine;

/** The most moves one `diffComments:move` takes: the editor sends a file's
 *  in writes of at most this many, and main refuses more. */
export const MAX_DIFF_COMMENT_MOVES = 1000;

/** A draft reply to a PR thread, rather than a comment on lines. */
export const isReplyDraft = (c: Pick<DiffComment, 'replyTo'>): boolean => c.replyTo != null;

/** Where a draft reply to `thread` sits: its thread's file and lines (line 1
 *  for a whole-file or outdated thread, which has none). */
export const replyAnchor = (
  thread: Pick<PrReviewThread, 'path' | 'line' | 'startLine'>,
): Pick<LineComment, 'filePath' | 'startLine' | 'endLine'> => {
  const endLine = thread.line ?? 1;
  return {
    filePath: thread.path,
    startLine: Math.min(thread.startLine ?? endLine, endLine),
    endLine,
  };
};

/** A PR review comment (a draft until Submit), rather than a note for the agent. */
export const isPrComment = (c: Kinded): boolean => c.kind === 'comment';

/** What a draft written in `viewScope` is: only a PR scope holds comments. */
export const kindFor = (viewScope: string, kind: DiffCommentKind | undefined): DiffCommentKind =>
  kind === 'comment' && isPrScope(viewScope) ? 'comment' : 'note';

/** A note still to send, or a PR comment still to submit. */
export const needsAttention = (c: Kinded & { sent?: boolean }): boolean =>
  !c.sent || isPrComment(c);

/** Clear sent (in `scope`, or everywhere): sent notes go; comments stay for Submit. */
export const clearedBySent = (c: Kinded & Scoped & { sent?: boolean }, scope?: string): boolean =>
  !!c.sent && !isPrComment(c) && (scope === undefined || c.viewScope === scope);

/** Submit posts its PR's comments (on lines, and replies), never its notes. */
export const isSubmittable = (c: Kinded & Scoped): boolean =>
  isPrScope(c.viewScope) && isPrComment(c);

/** A note on a PR that can become a PR comment. */
export const canPromote = (c: Kinded & Scoped): boolean =>
  isPrScope(c.viewScope) && !isPrComment(c);

/** A PR comment on lines that can become a note. A reply stays a comment: a
 *  note about a thread is "Ask agent". */
export const canDemote = (c: Kinded & Pick<DiffComment, 'replyTo'>): boolean =>
  isPrComment(c) && !isReplyDraft(c);

/** A PR's note or comment: what an agent may read and change through the control API. */
export const isPrDraft = (c: Scoped): boolean => isPrScope(c.viewScope);

/** Pruned when its file is gone from the checkout. A PR's drafts are kept: its
 *  files needn't exist there. */
export const isPrunable = (
  c: Scoped & { filePath: string },
  existingFilePaths: ReadonlySet<string>,
): boolean => !isPrScope(c.viewScope) && !existingFilePaths.has(c.filePath);

/**
 * Where a PR line draft stands against the PR's head now: written on that
 * head ('current'), on an older one, so its lines may sit on other code now
 * ('moved'), or not known ('unknown': written before Dash recorded it, or the
 * head couldn't be read). Replies sit on their thread, not on lines.
 */
export type AnchorStatus = 'current' | 'moved' | 'unknown';

export const anchorStatus = (
  c: Pick<DiffComment, 'commit'>,
  head: string | null | undefined,
): AnchorStatus => (!c.commit || !head ? 'unknown' : c.commit === head ? 'current' : 'moved');

/** A PR comment on a whole file the PR doesn't change (written off it, or the
 *  file dropped by a push since): the forge has no such file to post it on,
 *  so Submit holds it back. A note never posts. */
export const isOffPr = (
  c: Kinded & Pick<DiffComment, 'filePath'> & DiffCommentAnchor,
  prFiles: ReadonlySet<string>,
): boolean => isFileComment(c) && isPrComment(c) && !prFiles.has(c.filePath);

/** A line draft written on an older head of its PR: Submit holds it back. A
 *  file comment sits on no lines, so no head moves it. */
export const isMoved = (
  c: Pick<DiffComment, 'commit' | 'replyTo'> & DiffCommentAnchor,
  head: string | null | undefined,
): boolean => isOnLines(c) && !isReplyDraft(c) && anchorStatus(c, head) === 'moved';
