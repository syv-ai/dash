import { isPrComment, sortLine } from '@shared/diffComments';
import { commentPlace } from '@renderer/features/comments';
import type { PrCheck, PrFile, PrReviewThread } from '@shared/pr';
import type { DiffComment, DiffCommentAnchor } from '@shared/diffComments';
import type { FileChange } from '@shared/git';
import type { TextRange } from '@renderer/lib';
import type { FileBadges } from '@renderer/features/files';
import { threadLocation } from './threads';
import { isInlineThread } from './diff/prViewPolicy';
import { placeOrder, treeOrder, type NavStop } from '@renderer/features/files';
import { plural } from '@renderer/lib';
import { ciSentence } from './labels';

/*
 * The Review view's outline, as data: which PR it is about, the files with
 * their viewed marks and counts, the threads in their groups, the person's
 * drafts and the task's notes. Pure, so the rules are tested without a DOM.
 */

// ── Files and viewed marks ──

/** git's null object id: what a deleted file (no blob at head) is viewed at,
 *  as `git diff --raw` names a missing side. */
export const DELETED_BLOB = '0'.repeat(40);

/** The blob a viewed mark of `file` stores. */
export const viewedBlob = (file: Pick<PrFile, 'blob'>): string => file.blob ?? DELETED_BLOB;

/** A file is viewed while its mark names its blob at the current head: a push
 *  that changes it un-views it. */
export const isViewed = (file: PrFile, marks: Readonly<Record<string, string>>): boolean =>
  marks[file.path] === viewedBlob(file);

export interface FileRow {
  file: PrFile;
  viewed: boolean;
  threads: number;
  /** The person's comments on it (drafts the review will post). */
  drafts: number;
}

/** The PR's files in outline order (as the review Files tree lists them), each with its mark and counts. */
export function fileRows(
  files: readonly PrFile[],
  threads: readonly PrReviewThread[],
  marks: Readonly<Record<string, string>>,
  drafts: readonly DiffComment[],
): FileRow[] {
  const count = (paths: string[]) => {
    const m = new Map<string, number>();
    for (const p of paths) m.set(p, (m.get(p) ?? 0) + 1);
    return m;
  };
  const open = count(threads.filter((t) => !t.resolved).map((t) => t.path));
  const mine = count(drafts.filter(isPrComment).map((c) => c.filePath));
  return [...files]
    .sort((a, b) => treeOrder(a.path, b.path))
    .map((file) => ({
      file,
      viewed: isViewed(file, marks),
      threads: open.get(file.path) ?? 0,
      drafts: mine.get(file.path) ?? 0,
    }));
}

/** The first unviewed file after `from` in outline order, wrapping around;
 *  null when every other file is viewed. */
export function nextUnviewed(rows: readonly FileRow[], from: string | null): string | null {
  const at = rows.findIndex((r) => r.file.path === from);
  for (let i = 1; i <= rows.length; i++) {
    const row = rows[(at + i) % rows.length]!;
    if (!row.viewed && row.file.path !== from) return row.file.path;
  }
  return null;
}

/** The PR's files as a tree lists changes. */
export const prFileChanges = (files: readonly PrFile[]): FileChange[] =>
  files.map(({ path, status, oldPath, additions, deletions }) => ({
    path,
    status,
    staged: false,
    additions,
    deletions,
    ...(oldPath ? { oldPath } : {}),
  }));

/** The tree's per-file badges from the outline's rows: unresolved threads,
 *  and the person's draft comments. */
export function treeBadges(rows: readonly FileRow[]): Map<string, FileBadges> {
  const m = new Map<string, FileBadges>();
  for (const r of rows) {
    if (r.threads > 0 || r.drafts > 0)
      m.set(r.file.path, { threads: r.threads, comments: r.drafts });
  }
  return m;
}

/** The paths of the rows marked viewed. */
export const viewedPaths = (rows: readonly FileRow[]): Set<string> =>
  new Set(rows.filter((r) => r.viewed).map((r) => r.file.path));

// ── Threads ──

/** A row of the Threads tab, a thread either way: one posted on the PR, with
 *  the person's draft replies to it, or a draft thread the review will start,
 *  whose one entry is their draft comment. A thread holds comments (entries);
 *  a lone comment is a thread with one. */
export type ThreadItem =
  | { kind: 'posted'; thread: PrReviewThread; replies: DiffComment[] }
  | { kind: 'draft'; draft: DiffComment };

export interface ThreadGroups {
  /** Open threads (on the code or off it) and the person's draft threads. */
  unresolved: ThreadItem[];
  resolved: ThreadItem[];
}

/** Where a row sits for ordering: its file, then its line; a thread off the
 *  code (no line) leads its file. */
const itemPlace = (i: ThreadItem): { path: string; line: number } =>
  i.kind === 'posted'
    ? { path: i.thread.path, line: i.thread.line ?? 0 }
    : { path: i.draft.filePath, line: sortLine(i.draft) };

/**
 * The Threads tab's groups, each by file and line: open threads with the
 * person's draft threads among them, and resolved threads. A draft reply
 * goes with its thread; one whose thread is gone stands as its own draft thread.
 */
export function threadGroups(
  threads: readonly PrReviewThread[],
  drafts: readonly DiffComment[],
): ThreadGroups {
  const known = new Set(threads.map((t) => t.id));
  const replies = new Map<string, DiffComment[]>();
  const own: ThreadItem[] = [];
  for (const c of drafts) {
    if (c.replyTo && known.has(c.replyTo)) {
      const list = replies.get(c.replyTo);
      if (list) list.push(c);
      else replies.set(c.replyTo, [c]);
    } else own.push({ kind: 'draft', draft: c });
  }
  const item = (t: PrReviewThread): ThreadItem => ({
    kind: 'posted',
    thread: t,
    replies: replies.get(t.id) ?? [],
  });
  const byPlace = (a: ThreadItem, b: ThreadItem) => {
    const pa = itemPlace(a);
    const pb = itemPlace(b);
    return treeOrder(pa.path, pb.path) || pa.line - pb.line;
  };
  return {
    unresolved: [...threads.filter((t) => !t.resolved).map(item), ...own].sort(byPlace),
    resolved: threads
      .filter((t) => t.resolved)
      .map(item)
      .sort(byPlace),
  };
}

/** A thread drawn on a line of the code. */
type LineThread = PrReviewThread & { line: number };

/** The first open thread on the code in the Threads tab's order (by file,
 *  then line): what re-picking a narrow Threads opens at. Null with none. */
export function firstOpenThread(threads: readonly PrReviewThread[]): LineThread | null {
  return (
    threads
      .filter((t): t is LineThread => !t.resolved && isInlineThread(t))
      .sort((a, b) => treeOrder(a.path, b.path) || a.line - b.line)[0] ?? null
  );
}

/** The lines a thread on the code sits on, to reveal and select. */
export const threadRange = (t: LineThread): TextRange => ({
  startLineNumber: t.startLine ?? t.line,
  startColumn: 1,
  endLineNumber: t.line,
  endColumn: 1,
});

/** A thread's first comment's first line of text: what its row shows. */
export function threadHeadline(t: PrReviewThread): string {
  const body = t.comments[0]?.body ?? '';
  return (
    body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? ''
  );
}

/** A folded thread's tally: "2 replies · 1 draft · Resolved", each part
 *  only when it applies ('' for a lone open comment). */
export function threadTally(t: PrReviewThread, drafts: number): string {
  const replies = Math.max(0, t.comments.length - 1);
  return [
    replies > 0 ? plural(replies, 'reply', 'replies') : '',
    drafts > 0 ? plural(drafts, 'draft') : '',
    t.resolved ? 'Resolved' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Where a thread sits, split for a narrow row: the file's name with its
 *  line(s) ("a.ts:3-5", "a.ts (outdated)"), and its folder ("" at the root). */
export function threadPlace(t: PrReviewThread): { name: string; dir: string } {
  const slash = t.path.lastIndexOf('/');
  return {
    name: threadLocation({ ...t, path: t.path.slice(slash + 1) }),
    dir: slash > 0 ? t.path.slice(0, slash) : '',
  };
}

/** Where a draft comment sits, split as `threadPlace` splits a thread's:
 *  "a.ts:3", "a.ts:3-5" or "a.ts (file)", and its folder. */
export function draftPlace(c: Pick<DiffComment, 'filePath'> & DiffCommentAnchor): {
  name: string;
  dir: string;
} {
  const slash = c.filePath.lastIndexOf('/');
  return {
    name: commentPlace(c, c.filePath.slice(slash + 1)),
    dir: slash > 0 ? c.filePath.slice(0, slash) : '',
  };
}

// ── Drafts and notes ──

/** `items` grouped by file, files in tree order, each file's by line (one on
 *  the whole file first). */
export function groupByPath<T extends Pick<DiffComment, 'filePath' | 'startLine'>>(
  items: readonly T[],
): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const c of items) {
    const list = m.get(c.filePath);
    if (list) list.push(c);
    else m.set(c.filePath, [c]);
  }
  return [...m.entries()]
    .sort(([a], [b]) => treeOrder(a, b))
    .map(([path, list]) => [path, [...list].sort((a, b) => sortLine(a) - sortLine(b))]);
}

/** The person's comments and replies for the PR whose draft scope is `scope`. */
export function reviewComments(
  byFile: Readonly<Record<string, DiffComment[]>>,
  scope: string,
): DiffComment[] {
  return Object.values(byFile)
    .flat()
    .filter((c) => c.viewScope === scope && isPrComment(c));
}

/** The task's notes across every view: those still to send, and those sent. */
export function trayNotes(byFile: Readonly<Record<string, DiffComment[]>>): {
  unsent: DiffComment[];
  sent: DiffComment[];
} {
  const notes = Object.values(byFile)
    .flat()
    .filter((c) => !isPrComment(c));
  return { unsent: notes.filter((c) => !c.sent), sent: notes.filter((c) => c.sent) };
}

/**
 * Review mode's counts: Threads counts the threads of its Unresolved
 * group (open threads, on the code or off it, and the person's draft
 * threads; a draft reply sits in its thread), which the
 * view switch's tab shows too; Notes counts the task's unsent notes, as its
 * To send does.
 */
export function reviewTally(
  threads: readonly PrReviewThread[],
  comments: readonly DiffComment[],
  byFile: Readonly<Record<string, DiffComment[]>>,
): { threads: number; notes: number } {
  return {
    threads: threadGroups(threads, comments).unresolved.length,
    notes: trayNotes(byFile).unsent.length,
  };
}

// ── Navigation (⌥F9 / ⇧⌥F9) ──

/** A place next/previous thread lands on. */
/**
 * Every thread drawn on a line and every draft (notes and comments, one on
 * the whole file at line 0, ahead of its lines; a reply sits with its thread),
 * in outline order: files in tree order, then line.
 */
export function navStops(
  threads: readonly PrReviewThread[],
  drafts: readonly Pick<DiffComment, 'id' | 'filePath' | 'startLine' | 'replyTo'>[],
): NavStop[] {
  return [
    ...threads.filter(isInlineThread).map((t) => ({ path: t.path, line: t.line!, id: t.id })),
    ...drafts
      .filter((c) => c.replyTo == null)
      .map((c) => ({ path: c.filePath, line: sortLine(c), id: c.id })),
  ].sort(placeOrder);
}

// ── Header ──

/** "1 failing · 3 passing · 4 skipped": every state with checks in it, the
 *  ones that need a look first; "some unread" after failing and pending and
 *  before passing when some couldn't be read (`incomplete`), "couldn't be
 *  read" when none could; null with no checks and none unread. */
export function checksSummary(checks: readonly PrCheck[], incomplete: boolean): string | null {
  const n = { passing: 0, failing: 0, pending: 0, skipped: 0 };
  for (const c of checks) n[c.state]++;
  const count = (states: readonly (keyof typeof n)[]) =>
    states.filter((k) => n[k] > 0).map((k) => `${n[k]} ${k}`);
  // A failure read outranks the unread ones (`ciOfRead`), and the unread ones
  // outrank a pass: a narrow column cuts a summary's end, so it goes in that order.
  const unread = incomplete ? [checks.length > 0 ? 'some unread' : "couldn't be read"] : [];
  const parts = [...count(['failing', 'pending']), ...unread, ...count(['passing', 'skipped'])];
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The line under a PR's checks for those that couldn't be read, as the rollup's
 *  `unknown` says it; null when all were. */
export function unreadChecksNote(checks: readonly PrCheck[], incomplete: boolean): string | null {
  if (!incomplete) return null;
  return ciSentence('unknown', checks.length > 0);
}
