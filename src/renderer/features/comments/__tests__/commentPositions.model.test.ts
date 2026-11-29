import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import type { IRange, editor as monacoEditor } from 'monaco-editor';
import { isPrScope } from '@shared/prScope';
import type { DiffComment, DiffCommentInput, DiffCommentMove } from '@shared/types';
import {
  isDirty,
  onWorkingModel,
  workingFiles,
  workingPathIn,
  workingUri,
} from '@renderer/features/editor/__tests__/helpers/workingFiles';
import { runInit } from '@renderer/platform';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { trackRanges, workingRanges, type RangeTracker } from '../binding/rangeTracker';
import { useCommentsStore } from '../commentsStore';
import { commentsModule } from '../module';
import { createFakeMain, stampOf, type FakeMain } from './helpers/fakeCommentsMain';

vi.mock('@renderer/features/editor/monaco-workers', async () => {
  const { textModelMonaco } =
    await import('@renderer/features/editor/__tests__/helpers/textModels');
  return { monaco: textModelMonaco() };
});

// A conflict's offer to put the person's text back: no window to show it in.
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

// Main's own diff-comments handlers, repo and migrations, on an in-memory
// database, as diffCommentsIpc.test.ts sets them up: `ipcMain.handle`
// records each handler, which the renderer's calls reach in turn.
const mainSide = vi.hoisted(() => ({
  db: null as unknown,
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
}));
vi.mock('@main/db/client', () => ({ getRawDb: () => mainSide.db }));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) =>
      mainSide.handlers.set(channel, fn),
  },
}));

import { runMigrations } from '@main/db';
import { registerDiffCommentsIpc } from '@main/ipc/diffCommentsIpc';
import { diffCommentsRepo } from '@main/services/comments';

/*
 * Where a diff comment's lines are kept, checked against random sessions
 * (D98–D100). Each sequence is a seeded run of what a person, an agent and
 * the disk do to one or two files that one or two tasks share: typing lines
 * around and inside comments, deleting them, undo and redo, saves that land
 * or fail, reloads from disk, closing and reopening, a second pane, a task
 * switch, an agent moving or editing a PR draft, moving a note on a buffer
 * with unsaved edits or writing the file, a note edited from a read the
 * agent overtook, a comment removed mid-edit. It runs on Monaco's real text
 * models, the real model registry, store and range trackers, and main's own
 * diff-comments handlers and repo on an in-memory database, called through
 * one queue answered in order (the files on disk are the queue's too).
 * Beside each text the run keeps a reference (`RefText`): which lines of the
 * text it is, line by line, and each comment's lines, which it follows
 * through every edit from what Monaco changed (a comment is a set of whole
 * lines: a line keeps its place in it while any of it is left), and puts
 * back on an undo or redo. Lines may be empty, several to a file, and edits
 * cut anywhere: through a comment, in a line's middle, over several lines,
 * at several places at once. After every step the invariants below hold, or
 * the run fails with its seed and the shortest sequence that still breaks
 * one.
 *
 * The reference states the same rules as the tracker (`followEdits`' table)
 * by another mechanism: it follows lines by identity, not by number. So it
 * catches a slip in carrying the rules out, not a wrong rule: one stated
 * wrong here is wrong there too. It also takes the tracker's word that a
 * flush (`isFlush`) is only ever a load, which drops what an edit did and
 * places the comments from the file again: a flush from anything else is
 * not checked here.
 *
 * COMMENTS_MODEL_RUNS / COMMENTS_MODEL_STEPS raise the run for a local soak;
 * COMMENTS_MODEL_SEED replays one seed.
 */

const RUNS = Number(process.env.COMMENTS_MODEL_RUNS ?? 200);
const STEPS = Number(process.env.COMMENTS_MODEL_STEPS ?? 30);
const ONLY_SEED = process.env.COMMENTS_MODEL_SEED;
const PR_SCOPE = 'pr:github:4';
const LINES = 16;

// ── Randomness: a seeded PRNG (mulberry32) ──

type Rng = () => number;
function prng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: number, xs: readonly T[]): T => xs[Math.floor(r * xs.length) % xs.length]!;
const int = (r: number, lo: number, hi: number) => lo + Math.floor(r * (hi - lo + 1));

// ── A session: its files, tasks, comments, and what is done to them ──

interface SeedComment {
  task: number;
  file: number;
  start: number;
  end: number;
  scope: 'live' | typeof PR_SCOPE;
}
interface Session {
  files: string[];
  /** Each file's empty lines. */
  empty: number[][];
  tasks: number;
  comments: SeedComment[];
}

const OP_KINDS = [
  'typeAbove',
  'typeBelow',
  'typeInside',
  'typeAnywhere',
  'deleteComment',
  'deleteLines',
  'editInLine',
  'editAtOnce',
  'undo',
  'redo',
  'save',
  'saveFails',
  'reload',
  'close',
  'open',
  'openPane',
  'closePane',
  'switchTask',
  'agentMovesDraft',
  'agentEditsDraft',
  'agentWritesFile',
  'editNote',
  'removeComment',
  'mainAnswersOne',
] as const;
type OpKind = (typeof OP_KINDS)[number];
const WEIGHTS: Record<OpKind, number> = {
  typeAbove: 3,
  typeBelow: 3,
  typeInside: 3,
  typeAnywhere: 2,
  deleteComment: 3,
  deleteLines: 2,
  editInLine: 4,
  editAtOnce: 2,
  undo: 4,
  redo: 2,
  save: 4,
  saveFails: 1,
  reload: 1,
  close: 1,
  open: 2,
  openPane: 1,
  closePane: 1,
  switchTask: 1,
  agentMovesDraft: 2,
  agentEditsDraft: 1,
  agentWritesFile: 1,
  editNote: 2,
  removeComment: 1,
  mainAnswersOne: 2,
};

/** One step: what is done, the random numbers that choose where, and
 *  whether main answers everything asked before the next step. */
interface Op {
  kind: OpKind;
  picks: number[];
  settle: boolean;
}

function generate(seed: number, steps: number): { session: Session; ops: Op[] } {
  const r = prng(seed);
  const files = r() < 0.5 ? ['a.ts'] : ['a.ts', 'b.ts'];
  const tasks = r() < 0.5 ? 1 : 2;
  const comments: SeedComment[] = [];
  for (let task = 0; task < tasks; task++) {
    for (let file = 0; file < files.length; file++) {
      for (let n = int(r(), 1, 2); n > 0; n--) {
        const start = int(r(), 1, LINES - 3);
        // Some end on the file's last line.
        const end = r() < 0.2 ? LINES : start + int(r(), 0, 2);
        comments.push({ task, file, start, end, scope: 'live' });
      }
    }
    if (r() < 0.7) {
      const start = int(r(), 1, LINES - 2);
      comments.push({
        task,
        file: int(r(), 0, files.length - 1),
        start,
        end: start,
        scope: PR_SCOPE,
      });
    }
  }
  // Up to three, most often a comment's first or last line, the file's
  // last line among them.
  const empty = files.map((_, file) => {
    const edges = comments
      .filter((c) => c.file === file && c.scope === 'live')
      .flatMap((c) => [c.start, c.end]);
    const lines = Array.from({ length: int(r(), 0, 3) }, () =>
      r() < 0.7 && edges.length ? pick(r(), edges) : int(r(), 1, LINES),
    );
    return [...new Set(lines)];
  });
  const total = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  const ops: Op[] = Array.from({ length: steps }, () => {
    let w = r() * total;
    const kind = OP_KINDS.find((k) => (w -= WEIGHTS[k]) < 0) ?? 'save';
    return { kind, picks: [r(), r(), r(), r()], settle: r() < 0.6 };
  });
  // The editor opens on the first file.
  ops.unshift({ kind: 'open', picks: [0, 0, 0, 0], settle: true });
  return { session: { files, empty, tasks, comments }, ops };
}

// ── What a comment should be: the reference the system is checked against ──

interface Expected {
  id: string;
  taskId: string;
  file: string;
  scope: string;
  text: string;
  /** A save wrote its file without its lines, or the person removed it:
   *  it is gone for good. */
  deleted: boolean;
  /** A PR draft: the lines main has it on (only an agent moves them). */
  lines?: { startLine: number; endLine: number };
}

/** A line of a text, as the reference has it: its text, and an id of its
 *  own, new whenever an edit changes it. */
interface RefLine {
  text: string;
  id: string;
}
/** A text as the reference has it: its lines, and each working comment's
 *  lines by id (null once an edit took them all). */
interface RefText {
  lines: readonly RefLine[];
  owned: ReadonlyMap<string, ReadonlySet<string> | null>;
}
const textOfRef = (ref: RefText) => ref.lines.map((l) => l.text).join('\n');

/** Where comment `id` is in `ref`: from the first to the last of its lines,
 *  or null for none. */
function rangeIn(ref: RefText, id: string): { startLine: number; endLine: number } | null {
  const owned = ref.owned.get(id);
  if (!owned) return null;
  let s = -1;
  let e = -1;
  ref.lines.forEach((l, i) => {
    if (!owned.has(l.id)) return;
    if (s < 0) s = i;
    e = i;
  });
  return s < 0 ? null : { startLine: s + 1, endLine: e + 1 };
}

/** A line while an event's changes are made: the lines before the event it
 *  is (none for one put in new; two or more where lines were joined; one
 *  on both sides of a split). */
type Carrying = RefLine & { was: ReadonlySet<string> };

/**
 * One change of Monaco's, on `lines` (the text before it, as the change's
 * range has it): the line it begins on is still that line where some of it
 * is left before the change, and the line it ends on where the change ended
 * at its start or left some of it after; the lines between are gone. When
 * none of either is left, the one line left is the first's: the first line
 * of the text put in, unless that text has lines and one of its own before
 * them.
 */
function changeLines(
  lines: Carrying[],
  change: monacoEditor.IModelContentChange,
  newId: () => string,
) {
  const { startLineNumber: sl, startColumn: sc, endLineNumber: el, endColumn: ec } = change.range;
  const first = lines[sl - 1]!;
  const last = lines[el - 1]!;
  const before = first.text.slice(0, sc - 1);
  const after = last.text.slice(ec - 1);
  const parts = change.text.split('\n');
  const k = parts.length - 1;
  const was = parts.map(() => new Set<string>());
  const firstLeft = sc > 1;
  const lastLeft = ec === 1 || after !== '';
  if (firstLeft) for (const id of first.was) was[0]!.add(id);
  if (lastLeft) for (const id of last.was) was[k]!.add(id);
  if (!firstLeft && !lastLeft) {
    const at = k === 0 || change.text.startsWith('\n') ? 0 : k;
    for (const id of first.was) was[at]!.add(id);
  }
  const made = parts.map((part, i) => ({
    text: (i === 0 ? before : '') + part + (i === k ? after : ''),
    id: newId(),
    was: was[i]!,
  }));
  lines.splice(sl - 1, el - sl + 1, ...made);
}

/** `ref` after an edit event's changes, each in the text before any of
 *  them: the last first, so the ones before it are where they say. Each
 *  comment is then every line from the first to the last of the ones it
 *  had. */
function refAfter(
  ref: RefText,
  changes: readonly monacoEditor.IModelContentChange[],
  newId: () => string,
): RefText {
  const lines: Carrying[] = ref.lines.map((l) => ({ ...l, was: new Set([l.id]) }));
  for (const change of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
    changeLines(lines, change, newId);
  }
  const owned = new Map<string, ReadonlySet<string> | null>();
  for (const [id, had] of ref.owned) {
    const kept = had
      ? lines.flatMap((l, i) => ([...l.was].some((w) => had.has(w)) ? [i] : []))
      : [];
    owned.set(
      id,
      kept.length > 0
        ? new Set(lines.slice(kept[0], kept[kept.length - 1]! + 1).map((l) => l.id))
        : null,
    );
  }
  return { lines: lines.map(({ text, id }) => ({ text, id })), owned };
}

/** The text an undo or redo returns to, `back`, with each comment it has no
 *  word of (one moved from outside since: an undo puts it back no more) on
 *  the lines the change took it to, `followed`, or, back at the saved text,
 *  on the lines the file has it on, `saved`: each the same text, line by
 *  line. */
function backTo(back: RefText, followed: RefText, saved?: RefText): RefText {
  const owned = new Map(back.owned);
  for (const id of followed.owned.keys()) {
    if (owned.has(id)) continue;
    const at = rangeIn(saved ?? followed, id);
    owned.set(
      id,
      at ? new Set(back.lines.slice(at.startLine - 1, at.endLine).map((l) => l.id)) : null,
    );
  }
  return { lines: back.lines, owned };
}

class Violation extends Error {
  constructor(
    readonly invariant: string,
    message: string,
  ) {
    super(`${invariant}: ${message}`);
  }
}
function holds(invariant: string, ok: boolean, message: () => string): void {
  if (!ok) throw new Violation(invariant, message());
}

// ── One run ──

let runs = 0;

interface Pane {
  holder: string;
  file: string;
  view: 'live' | typeof PR_SCOPE;
  taskId: string;
  tracker: RangeTracker;
}

async function run(
  session: Session,
  ops: readonly Op[],
): Promise<{ log: string[]; failure?: Violation }> {
  const n = ++runs;
  const dir = `/w${n}`;
  const taskIds = Array.from({ length: session.tasks }, (_, i) => `r${n}t${i + 1}`);
  const mainSays: string[] = [];
  const repo = diffCommentsRepo();
  /** The revisions the agent's writes took each row to. */
  const agentWrote: Array<{ id: string; revision: number }> = [];
  /** Text edits asked of main and not answered: the text, and the revision
   *  of the read the person edited. */
  const notes: Array<{ id: string; text: string; from: number }> = [];
  /** Main answers an edit of a note's text: unless an agent wrote the row
   *  past the read it was edited from (CONFLICT: theirs stays), the text is
   *  the person's. */
  const answersNote = (input: DiffCommentInput) => {
    const i = notes.findIndex((note) => note.id === input.id && note.text === input.text);
    if (i < 0) return;
    const [note] = notes.splice(i, 1);
    const overtaken = agentWrote.some((w) => w.id === note!.id && w.revision > note!.from);
    const c = expected.find((e) => e.id === note!.id)!;
    if (!overtaken && !c.deleted) c.text = note!.text;
  };
  const main: FakeMain = createFakeMain({
    invoke: (channel, args) => mainSide.handlers.get(channel)!(null, args),
    violation: (what) => mainSays.push(what),
    answering: (channel, args) => {
      if (channel === 'diffComments:upsert') answersNote(args as DiffCommentInput);
      if (channel === 'diffComments:move') {
        for (const { id } of (args as { moves: DiffCommentMove[] }).moves) {
          const row = repo.get(id);
          if (row && isPrScope(row.viewScope)) mainSays.push(`a working edit moves PR draft ${id}`);
        }
      }
    },
  });
  installWindow(makeElectronApiMock(main.api));
  const store = () => useCommentsStore.getState();
  const abs = (file: string) => `${dir}/${file}`;

  // The rows a comment's foreign keys name.
  const db = mainSide.db as Database.Database;
  db.prepare(`INSERT INTO projects (id, name, path) VALUES (?, 'p', ?)`).run(`r${n}`, dir);
  for (const taskId of taskIds) {
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES (?, ?, ?, 'b', ?)`,
    ).run(taskId, `r${n}`, taskId, dir);
  }

  // The disk, its reference, and the rows main holds.
  let ided = 0;
  const newId = () => `#${++ided}`;
  /** Each file's text on disk, as the reference has it. */
  const diskRef = new Map<string, RefText>();
  for (const [f, file] of session.files.entries()) {
    const base = file.split('.')[0]!;
    const lines = Array.from({ length: LINES }, (_, i) => ({
      text: session.empty[f]!.includes(i + 1) ? '' : `${base}${i + 1}`,
      id: newId(),
    }));
    main.disk.set(abs(file), { text: lines.map((l) => l.text).join('\n'), mtimeMs: 1 });
    diskRef.set(file, { lines, owned: new Map() });
  }
  const expected: Expected[] = session.comments.map((c, i) => {
    const file = session.files[c.file]!;
    const row = repo.upsertFromUser({
      id: `r${n}c${i + 1}`,
      taskId: taskIds[c.task]!,
      filePath: file,
      startLine: c.start,
      endLine: c.end,
      text: `note ${i + 1}`,
      sent: false,
      viewScope: c.scope,
      commit: c.scope === 'live' ? null : 'head',
      kind: c.scope === 'live' ? 'note' : 'comment',
    });
    main.seeded(row);
    return {
      id: row.id,
      taskId: row.taskId,
      file,
      scope: c.scope,
      text: row.text,
      deleted: false,
      ...(c.scope === 'live' ? {} : { lines: { startLine: c.start, endLine: c.end } }),
    };
  });

  // Each working comment is the lines it was written on.
  for (const [i, c] of session.comments.entries()) {
    if (c.scope !== 'live') continue;
    const ref = diskRef.get(session.files[c.file]!)!;
    const ids = ref.lines.slice(c.start - 1, c.end).map((l) => l.id);
    (ref.owned as Map<string, ReadonlySet<string>>).set(expected[i]!.id, new Set(ids));
  }

  // The app as it boots: the comments module, and the working models'
  // trackers for the tasks whose folder holds them (here: every task, D100).
  const stopModule = runInit(commentsModule.init);
  const ranges = workingRanges({
    ownersOf: (uri) => {
      const filePath = workingPathIn(dir, uri);
      return filePath === null ? [] : taskIds.map((taskId) => ({ taskId, filePath }));
    },
    isDirty,
  });
  const offWorking = onWorkingModel(ranges);

  const open = new Map<string, monacoEditor.ITextModel>();
  const panes: Pane[] = [];
  let shown = taskIds[0]!;
  let typed = 0;
  let edits = 0;
  /** Files an agent moved in: each with an mtime older than any before. */
  let movedIn = 0;
  /** A clean buffer that kept its text over what an agent wrote. */
  let kept: string | null = null;
  /** Drafts the person began editing: the row as they began. */
  const editing = new Map<string, DiffComment>();
  let panesMade = 0;
  const log: string[] = [];

  const flush = async () => {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 64; i++) await Promise.resolve();
      vi.runOnlyPendingTimers();
    }
  };
  const settle = async () => {
    for (let i = 0; i < 1000; i++) {
      await flush();
      if (main.pending() === 0) return;
      while (main.pending() > 0) main.answer();
    }
    throw new Error('main is still being asked after 1000 rounds');
  };

  /** Each open model's reference: now, and at each version it had (what
   *  an undo or redo back to it puts back). */
  const refs = new WeakMap<
    monacoEditor.ITextModel,
    { now: RefText; at: Map<number, RefText>; stop(): void }
  >();
  /** Comment `id` was moved from outside the edits: no undo or redo of
   *  `ref`'s model puts it back where it was. */
  const forgetIn = (ref: { at: Map<number, RefText> }, id: string) => {
    for (const [version, text] of ref.at) {
      const owned = new Map(text.owned);
      owned.delete(id);
      ref.at.set(version, { ...text, owned });
    }
  };
  /** The reference fell out of step with a buffer's text. */
  let outOfStep: string | null = null;
  /** Follow `model`'s edits from the text on disk it was opened with (a
   *  model kept from before its file closed too: its comments are where
   *  main has them again). */
  const follow = (file: string, model: monacoEditor.ITextModel) => {
    refs.get(model)?.stop();
    const ref = { now: diskRef.get(file)!, at: new Map<number, RefText>(), stop: () => {} };
    ref.at.set(model.getAlternativeVersionId(), ref.now);
    refs.set(model, ref);
    ref.stop = () => listener.dispose();
    const listener = model.onDidChangeContent((e) => {
      const version = model.getAlternativeVersionId();
      // A load from disk (a reload, a clean buffer taking an agent's
      // write) ends the undo history.
      if (e.isFlush) ref.at.clear();
      const back = e.isUndoing || e.isRedoing ? ref.at.get(version) : undefined;
      ref.now = e.isFlush
        ? diskRef.get(file)!
        : back
          ? backTo(
              back,
              refAfter(ref.now, e.changes, newId),
              // The registry heard of the edit first.
              isDirty(model.uri.toString()) ? undefined : diskRef.get(file),
            )
          : refAfter(ref.now, e.changes, newId);
      ref.at.set(version, ref.now);
      if (textOfRef(ref.now) !== model.getValue()) outOfStep ??= `${file} at version ${version}`;
    });
  };
  const refOf = (file: string) => {
    const model = open.get(file);
    return model ? refs.get(model)!.now : diskRef.get(file)!;
  };
  const working = (file: string) =>
    expected.filter((c) => c.file === file && c.scope === 'live' && !c.deleted);
  const placed = (file: string) =>
    working(file).flatMap((c) => {
      const at = rangeIn(refOf(file), c.id);
      return at ? [{ c, ...at }] : [];
    });
  const openFiles = () => session.files.filter((f) => open.has(f));

  // ── What the person, the editor, an agent and the disk do ──

  /** One edit of `file`, as the person makes it: an undo step of its own,
   *  of one change or several at once (more cursors). */
  const edit = (file: string, changes: Array<{ range: IRange; text: string }>) => {
    const model = open.get(file)!;
    model.pushStackElement();
    model.pushEditOperations([], changes, () => null);
    model.pushStackElement();
  };
  const at = (sl: number, sc: number, el = sl, ec = sc): IRange => ({
    startLineNumber: sl,
    startColumn: sc,
    endLineNumber: el,
    endColumn: ec,
  });
  /** Text put in: a typed line, an empty one, Enter, or lines. */
  const TEXTS = ['', 'x', '\n', '\n\n', 'x\n', '\nx', 'x\ny', 'x\n\n'];
  const someText = (r: number) => pick(r, TEXTS).replace(/[xy]/g, () => `n${++typed}`);
  const show = (text: string) => JSON.stringify(text);

  /** Type `count` new lines above line `before` of `file` (below the last
   *  line, past it), one of two ways: at the start of that line, or after
   *  the end of the line above it. The text is the same; the edit Monaco
   *  makes is not. */
  const type = (file: string, before: number, form: number, count: number) => {
    const model = open.get(file)!;
    const lines = Array.from({ length: count }, () => `n${++typed}`);
    const atStart = before === 1 || (form < 0.5 && before <= model.getLineCount());
    const where = atStart ? at(before, 1) : at(before - 1, model.getLineMaxColumn(before - 1));
    const text = atStart
      ? lines.map((l) => `${l}\n`).join('')
      : lines.map((l) => `\n${l}`).join('');
    edit(file, [{ range: where, text }]);
    const how = atStart ? 'at its start' : 'after the line above';
    return `type ${count} line(s) above line ${before} of ${file} (${how})`;
  };
  /** Delete lines `a`..`b` of `file` whole, one of two ways: from the start
   *  of `a` to the start of the line after `b`, or from the end of the line
   *  before `a` to the end of `b` (Delete Line on a file's last line). */
  const remove = (file: string, a: number, b: number, form: number) => {
    const model = open.get(file)!;
    const last = model.getLineCount();
    const max = (line: number) => model.getLineMaxColumn(line);
    const fromEnd = a > 1 && (form >= 0.5 || b === last);
    const range = fromEnd
      ? at(a - 1, max(a - 1), b, max(b))
      : b < last
        ? at(a, 1, b + 1, 1)
        : at(1, 1, last, max(last));
    edit(file, [{ range, text: '' }]);
    return `delete lines ${a}-${b} of ${file}${fromEnd ? ' (from the end of the line above)' : ''}`;
  };

  /** The editor saves `file`. */
  const save = (file: string, { overwrite = false, fails = false } = {}) => {
    const model = open.get(file)!;
    /** The buffer as the save took it. */
    let wrote: RefText | undefined;
    void workingFiles.save(
      model,
      (content, expected) => {
        wrote = refs.get(model)!.now;
        return main.writeFile(abs(file), content, expected, fails);
      },
      {
        ...(overwrite ? { overwrite: stampOf(main.disk.get(abs(file))!) } : {}),
        // The reference: the disk has the buffer as it was written, and a
        // comment whose lines it lacks is gone.
        written: () => {
          diskRef.set(file, wrote!);
          for (const c of working(file)) if (!rangeIn(wrote!, c.id)) c.deleted = true;
        },
      },
    );
  };

  /** The file as the editor reads it, once the saves under way have
   *  landed. (A read from before a save, answered after it, is the
   *  registry's to drop: `acquireWorking`, pinned in models.test.) */
  const readDisk = async (file: string) => {
    await settle();
    const asked = main.readFile(abs(file));
    await settle();
    return asked;
  };
  const openFile = async (file: string) => {
    const disk = await readDisk(file);
    const model = workingFiles.load(abs(file), disk.text, disk.stamp);
    if (model.getValue() !== textOfRef(diskRef.get(file)!)) outOfStep ??= `${file} as opened`;
    follow(file, model);
    open.set(file, model);
    workingFiles.retainTabs(openFiles().map(abs));
    return model;
  };
  const trackPane = (pane: Omit<Pane, 'tracker' | 'taskId'>): Pane => ({
    ...pane,
    taskId: shown,
    tracker: trackRanges(open.get(pane.file)!, {
      taskId: shown,
      filePath: pane.file,
      scope: pane.view,
    }),
  });

  /**
   * An agent moves a working note on a buffer with unsaved edits (dashctl
   * writes any row), and main's answer lands before the next step. Only one
   * the buffer, the file and main all have on the same lines (the editor's
   * unsaved move of a note stands over main's, `Unsaved`), to lines the
   * buffer and the file both have there (else main's lines name other text
   * than the buffer's). The note is then on those lines, and an undo or redo
   * moves it from there, as any edit does; one back to the saved text puts
   * it where the file has it.
   */
  const agentMovesNote = async (p0: number, p1: number, p2: number) => {
    if (main.pending() > 0) return null;
    const notes = expected.filter((c) => {
      const model = open.get(c.file);
      if (c.lines || c.deleted || !model || !isDirty(model.uri.toString())) return false;
      const buffer = rangeIn(refOf(c.file), c.id);
      const disk = rangeIn(diskRef.get(c.file)!, c.id);
      const row = repo.get(c.id);
      return (
        !!buffer &&
        !!disk &&
        !!row &&
        buffer.startLine === disk.startLine &&
        buffer.endLine === disk.endLine &&
        row.startLine === disk.startLine &&
        row.endLine === disk.endLine
      );
    });
    if (!notes.length) return null;
    const c = pick(p0, notes);
    const model = open.get(c.file)!;
    const ref = refs.get(model)!;
    const row = repo.get(c.id)!;
    const disk = diskRef.get(c.file)!;
    const last = Math.min(ref.now.lines.length, disk.lines.length);
    const startLine = Math.min(last, Math.max(1, row.startLine + int(p1, -3, 3)));
    const endLine = Math.min(last, startLine + int(p2, 0, 1));
    const both = (i: number) => ref.now.lines[i - 1]!.id === disk.lines[i - 1]!.id;
    for (let i = startLine; i <= endLine; i++) if (!both(i)) return null;
    const on = (text: RefText): RefText => ({
      ...text,
      owned: new Map(text.owned).set(
        c.id,
        new Set(text.lines.slice(startLine - 1, endLine).map((l) => l.id)),
      ),
    });
    ref.now = on(ref.now);
    forgetIn(ref, c.id);
    ref.at.set(model.getAlternativeVersionId(), ref.now);
    diskRef.set(c.file, on(disk));
    const saved = main.agentWrites(() => repo.upsertFromAgent({ ...row, startLine, endLine }));
    agentWrote.push({ id: c.id, revision: saved.revision });
    await settle();
    return `an agent moves note ${c.id} to ${startLine}-${endLine} (buffer dirty)`;
  };

  const apply = async (op: Op): Promise<string | null> => {
    const [p0 = 0, p1 = 0, p2 = 0, p3 = 0] = op.picks;
    const anOpenFile = () => (openFiles().length ? pick(p0, openFiles()) : null);
    switch (op.kind) {
      case 'typeAbove':
      case 'typeBelow':
      case 'typeInside': {
        const file = anOpenFile();
        if (!file) return null;
        const targets = placed(file).filter(
          (t) => op.kind !== 'typeInside' || t.endLine > t.startLine,
        );
        if (!targets.length) return null;
        const t = pick(p1, targets);
        const before =
          op.kind === 'typeAbove'
            ? t.startLine
            : op.kind === 'typeBelow'
              ? t.endLine + 1
              : int(p3, t.startLine + 1, t.endLine);
        return `${type(file, before, p2, int(p3, 1, 2))} [${op.kind.slice(4).toLowerCase()} ${t.c.id}]`;
      }
      case 'typeAnywhere': {
        const file = anOpenFile();
        if (!file) return null;
        return type(file, int(p1, 1, open.get(file)!.getLineCount() + 1), p2, int(p3, 1, 2));
      }
      case 'deleteComment': {
        const file = anOpenFile();
        if (!file) return null;
        const last = open.get(file)!.getLineCount();
        const targets = placed(file);
        if (!targets.length) return null;
        const t = pick(p1, targets);
        // Its lines, a line more or less at either end: a cut through it,
        // or through it and a neighbour.
        const by = (r: number) => (r < 0.2 ? -1 : r < 0.4 ? 1 : 0);
        const a = Math.max(1, t.startLine + by(p2));
        const b = Math.min(last, Math.max(a, t.endLine + by(p3)));
        return `${remove(file, a, b, p3)} [${t.c.id}'s lines]`;
      }
      case 'deleteLines': {
        const file = anOpenFile();
        if (!file) return null;
        const last = open.get(file)!.getLineCount();
        const a = int(p1, 1, last);
        const b = Math.min(a + int(p2, 0, 2), last);
        return remove(file, a, b, p3);
      }
      case 'editInLine': {
        // From anywhere on a line to anywhere on it or a line or two below,
        // replaced by nothing, a word, or lines.
        const file = anOpenFile();
        if (!file) return null;
        const model = open.get(file)!;
        const last = model.getLineCount();
        const more = prng(Math.floor(p3 * 2 ** 32));
        const sl = int(p1, 1, last);
        const el = Math.min(last, sl + (p2 < 0.6 ? 0 : int(more(), 1, 2)));
        const sc = int(more(), 1, model.getLineMaxColumn(sl));
        const ec = int(more(), el === sl ? sc : 1, model.getLineMaxColumn(el));
        const text = someText(more());
        if (text === '' && sl === el && sc === ec) return null;
        edit(file, [{ range: at(sl, sc, el, ec), text }]);
        return `replace ${sl}:${sc}-${el}:${ec} of ${file} with ${show(text)}`;
      }
      case 'editAtOnce': {
        // Two cursors: text put in, or a line's end cut, on two lines (or
        // two places on one), given in either order.
        const file = anOpenFile();
        if (!file) return null;
        const model = open.get(file)!;
        const last = model.getLineCount();
        const more = prng(Math.floor(p3 * 2 ** 32));
        const lines = [int(p1, 1, last), int(p2, 1, last)].sort((a, b) => a - b);
        const columns = lines.map((l) => int(more(), 1, model.getLineMaxColumn(l)));
        if (lines[0] === lines[1]) columns.sort((a, b) => a - b);
        // Cursors in one place are one cursor.
        if (lines[0] === lines[1] && columns[0] === columns[1]) return null;
        const changes = lines.map((l, i) => {
          const c = columns[i]!;
          const cuts = lines[0] !== lines[1] && more() < 0.3;
          return cuts
            ? { range: at(l, c, l, model.getLineMaxColumn(l)), text: '' }
            : { range: at(l, c), text: someText(more()) };
        });
        if (more() < 0.5) changes.reverse();
        edit(file, changes);
        const said = changes.map(
          (ch) =>
            `${ch.range.startLineNumber}:${ch.range.startColumn}-${ch.range.endColumn} ${show(ch.text)}`,
        );
        return `edit ${file} at once at ${said.join(' and ')}`;
      }
      case 'undo':
      case 'redo': {
        const file = anOpenFile();
        if (!file) return null;
        const model = open.get(file)!;
        if (op.kind === 'undo') await model.undo();
        else await model.redo();
        return `${op.kind} in ${file}`;
      }
      case 'save':
      case 'saveFails': {
        const file = anOpenFile();
        if (!file || !isDirty(workingUri(abs(file)))) return null;
        const fails = op.kind === 'saveFails';
        const overwrite = !fails && p1 < 0.3;
        save(file, { overwrite, fails });
        return `save ${file}${op.kind === 'saveFails' ? ' (the write fails)' : overwrite ? ' (overwrite)' : ''}`;
      }
      case 'reload': {
        const file = anOpenFile();
        if (!file) return null;
        const model = open.get(file)!;
        const disk = await readDisk(file);
        // Over unsaved edits that left the file's text, the load swaps
        // nothing (no flush) and the undo history stays; the edits are given
        // up all the same: each comment is back where the file has it, and
        // one that moved for it was moved from outside the edits.
        const same = isDirty(model.uri.toString()) && model.getValue() === disk.text;
        workingFiles.load(abs(file), disk.text, disk.stamp, true);
        if (same) {
          const ref = refs.get(model)!;
          const onDisk = diskRef.get(file)!;
          for (const id of ref.now.owned.keys()) {
            const was = rangeIn(ref.now, id);
            const to = rangeIn(onDisk, id);
            if (was && !(to && was.startLine === to.startLine && was.endLine === to.endLine)) {
              forgetIn(ref, id);
            }
          }
          ref.now = onDisk;
          ref.at.set(model.getAlternativeVersionId(), onDisk);
        }
        return `reload ${file} from disk${same ? ' (the same text)' : ''}`;
      }
      case 'close': {
        const file = anOpenFile();
        if (!file) return null;
        const model = open.get(file)!;
        for (const pane of panes.filter((p) => p.file === file)) {
          pane.tracker.release();
          workingFiles.release(pane.holder, model);
          panes.splice(panes.indexOf(pane), 1);
        }
        open.delete(file);
        workingFiles.retainTabs(openFiles().map(abs));
        return `close ${file}${isDirty(model.uri.toString()) ? ' with unsaved edits' : ''}`;
      }
      case 'open': {
        const closed = session.files.filter((f) => !open.has(f));
        if (!closed.length) return null;
        const file = pick(p0, closed);
        await openFile(file);
        // A task's comments come in with its list: in the app that is long
        // before the person types (D99 as built: earlier edits miss them).
        await settle();
        return `open ${file}`;
      }
      case 'openPane': {
        if (panes.length >= 2) return null;
        const file = pick(p0, session.files);
        const view = p1 < 0.5 ? 'live' : PR_SCOPE;
        if (!open.has(file)) {
          await openFile(file);
          await settle();
        }
        const holder = `r${n}p${++panesMade}`;
        const disk = await readDisk(file);
        workingFiles.show(holder, abs(file), disk.text, disk.stamp);
        panes.push(trackPane({ holder, file, view }));
        return `open a pane on ${file} (${view === 'live' ? 'working view' : 'live PR view'})`;
      }
      case 'closePane': {
        if (!panes.length) return null;
        const pane = pick(p0, panes);
        pane.tracker.release();
        workingFiles.release(pane.holder, open.get(pane.file)!);
        panes.splice(panes.indexOf(pane), 1);
        return `close the pane on ${pane.file}`;
      }
      case 'switchTask': {
        if (taskIds.length < 2) return null;
        shown = taskIds.find((t) => t !== shown)!;
        void store().loadForTask(shown);
        // Each pane shows the task the editor shows.
        for (const [i, pane] of panes.entries()) {
          pane.tracker.release();
          panes[i] = trackPane(pane);
        }
        return `switch to task ${shown.slice(-2)}`;
      }
      case 'agentMovesDraft':
      case 'agentEditsDraft': {
        const note =
          op.kind === 'agentMovesDraft' && p3 < 0.5 && (await agentMovesNote(p0, p1, p2));
        if (note) return note;
        const drafts = expected.filter((c) => c.lines && !c.deleted);
        if (!drafts.length) return null;
        const c = pick(p0, drafts);
        const row = repo.get(c.id)!;
        const draft = { ...row };
        let did = `an agent edits ${c.id}'s text`;
        if (op.kind === 'agentMovesDraft') {
          const startLine = Math.max(1, row.startLine + int(p1, -3, 3));
          c.lines = { startLine, endLine: startLine + int(p2, 0, 1) };
          Object.assign(draft, c.lines);
          did = `an agent moves ${c.id} to ${startLine}-${c.lines.endLine}`;
        } else {
          c.text = draft.text = `${row.text}+`;
        }
        // dashctl's write (`TaskReviews.saveAgentDraft`): the repo's, then the event.
        const saved = main.agentWrites(() => repo.upsertFromAgent(draft));
        agentWrote.push({ id: c.id, revision: saved.revision });
        return did;
      }
      case 'agentWritesFile': {
        const file = pick(p0, session.files);
        const disk = main.disk.get(abs(file))!;
        const lines = disk.text.split('\n');
        // In place: an outside write moves no line, so no comment should move.
        const i = int(p1, 0, lines.length - 1);
        lines[i] = `${lines[i]}~${++typed}`;
        disk.text = lines.join('\n');
        // In place: the line is the same line.
        const ref = diskRef.get(file)!;
        diskRef.set(file, {
          ...ref,
          lines: ref.lines.map((l, j) => (j === i ? { ...l, text: lines[i]! } : l)),
        });
        // Written now; or within the clock's tick of the last write (the
        // size tells them apart); or moved in, with the older mtime it had.
        const when = p2 < 0.2 ? 'same tick' : p2 < 0.35 ? 'moved in' : 'now';
        if (when === 'now') disk.mtimeMs += 1;
        if (when === 'moved in') disk.mtimeMs = -1000 * ++movedIn;
        const model = open.get(file);
        const reloads = model && !isDirty(model.uri.toString());
        // The watcher reloads a clean buffer; a dirty one keeps its edits.
        if (reloads) {
          workingFiles.load(abs(file), disk.text, stampOf(disk));
          if (model.getValue() !== disk.text) kept = `${file}, over a write ${when}`;
        }
        const how = when === 'now' ? '' : ` (${when})`;
        return `an agent writes line ${i + 1} of ${file}${how}${model ? (reloads ? ' (reloaded)' : ' (buffer dirty)') : ''}`;
      }
      case 'editNote': {
        // A note or PR draft the store shows, or one the person began
        // editing (and may since have been changed by the agent, or removed).
        const shownRows = Object.values(store().byFile).flat();
        const ids = [...new Set([...shownRows.map((c) => c.id), ...editing.keys()])].sort();
        if (!ids.length) return null;
        const id = pick(p0, ids);
        const row = shownRows.find((c) => c.id === id);
        const began = editing.get(id);
        if (!began && row && p1 < 0.4) {
          editing.set(id, row);
          return `begin editing ${id}'s text (at revision ${row.revision})`;
        }
        editing.delete(id);
        const from = began ?? row!;
        const text = `${from.text}!${++edits}`;
        // Main hears of it only if the store still has it (else the person is
        // told it was deleted): a note it never hears stays unanswered.
        notes.push({ id, text, from: from.revision });
        store().updateText(id, text, from);
        return began
          ? `finish editing ${id}'s text, from revision ${from.revision}`
          : `edit ${id}'s text`;
      }
      case 'removeComment': {
        const shownRows = Object.values(store().byFile).flat();
        if (!shownRows.length) return null;
        const row = pick(p0, shownRows);
        expected.find((e) => e.id === row.id)!.deleted = true;
        store().remove(row.id);
        return `remove ${row.id}`;
      }
      case 'mainAnswersOne': {
        if (!main.pending()) return null;
        main.answer();
        return 'main answers one call';
      }
    }
  };

  // ── The invariants ──

  const seenRevision = new Map<string, number>();
  /** Checked after every step, whatever is in flight. */
  const alwaysHolds = () => {
    holds('the reference keeps step with each buffer', !outOfStep, () => `${outOfStep}`);
    holds('main never refuses a rule', mainSays.length === 0, () => mainSays.join('; '));
    // No save wrote over the file an agent wrote: a clean buffer takes it.
    holds('a clean buffer takes the file an agent wrote', !kept, () => `${kept} kept its text`);
    for (const [taskId, byFile] of Object.entries(store().byTask)) {
      const ids = Object.values(byFile)
        .flat()
        .map((c) => c.id);
      holds(
        'no comment is duplicated',
        new Set(ids).size === ids.length,
        () => `${taskId}: ${ids.join(', ')}`,
      );
    }
    const all = Object.values(store().byTask).flatMap((byFile) => Object.values(byFile).flat());
    for (const c of all) {
      const before = seenRevision.get(c.id) ?? 0;
      holds(
        'revisions only grow',
        c.revision >= before,
        () => `${c.id}: ${before} → ${c.revision}`,
      );
      seenRevision.set(c.id, c.revision);
      const ref = expected.find((e) => e.id === c.id);
      holds('a deleted comment never comes back', !ref?.deleted, () => `${c.id} is shown`);
    }
  };

  /** Checked once nothing is in flight. */
  const settledHolds = () => {
    for (const c of expected) {
      const row = repo.get(c.id);
      if (c.deleted) {
        holds('a deleted comment never comes back', !row, () => `${c.id} is in main`);
        continue;
      }
      holds(
        'no comment is lost unless a save deleted its lines',
        !!row,
        () => `${c.id} is not in main`,
      );
      holds(
        'main has each comment’s text',
        row!.text === c.text,
        () => `${c.id}: "${row!.text}", not "${c.text}"`,
      );
      if (c.lines) {
        holds(
          'working edits never move or delete a PR draft',
          row!.startLine === c.lines.startLine && row!.endLine === c.lines.endLine,
          () =>
            `${c.id} at ${row!.startLine}-${row!.endLine}, not ${c.lines!.startLine}-${c.lines!.endLine}`,
        );
        continue;
      }
      const onDisk = rangeIn(diskRef.get(c.file)!, c.id);
      holds(
        'main has each comment on the lines of its text on disk',
        !!onDisk && row!.startLine === onDisk.startLine && row!.endLine === onDisk.endLine,
        () =>
          `${c.id} at ${row!.startLine}-${row!.endLine} in main, ` +
          `${onDisk ? `${onDisk.startLine}-${onDisk.endLine}` : 'nowhere'} on disk`,
      );
    }

    const { byTask } = store();
    for (const taskId of Object.keys(byTask)) {
      const shownRows = Object.values(byTask[taskId]!).flat();
      for (const c of expected.filter((e) => e.taskId === taskId && !e.deleted)) {
        const row = shownRows.find((r) => r.id === c.id);
        const want = c.lines ?? rangeIn(refOf(c.file), c.id);
        holds(
          'the store shows each comment where its buffer has its text',
          want ? !!row && row.startLine === want.startLine && row.endLine === want.endLine : !row,
          () =>
            `${c.id} shown at ${row ? `${row.startLine}-${row.endLine}` : 'nowhere'}, ` +
            `buffer has it at ${want ? `${want.startLine}-${want.endLine}` : 'nowhere (deleted, unsaved)'}`,
        );
        holds(
          'the store shows each comment’s text',
          !row || row.text === c.text,
          () => `${c.id}: "${row!.text}", not "${c.text}"`,
        );
      }
    }

    for (const pane of panes) {
      const model = open.get(pane.file)!;
      const clamp = (l: number) => Math.min(Math.max(1, l), model.getLineCount());
      const want = Object.values(byTask[pane.taskId] ?? {})
        .flat()
        .filter((c) => c.filePath === pane.file && c.viewScope === pane.view)
        .map((c) => `${c.id}@${clamp(c.startLine)}-${clamp(c.endLine)}`)
        .sort();
      const got = pane.tracker.live
        .get()
        .map((c) => `${c.id}@${c.startLine}-${c.endLine}`)
        .sort();
      holds(
        'every pane shows the store’s comments',
        got.join() === want.join(),
        () => `pane on ${pane.file}: [${got}] vs store [${want}]`,
      );
    }
  };

  let failure: Violation | undefined;
  try {
    void store().loadForTask(shown);
    await settle();
    for (const op of ops) {
      log.push((await apply(op)) ?? `(${op.kind}: nothing to do)`);
      await flush();
      if (op.settle) await settle();
      alwaysHolds();
      if (main.pending() === 0) settledHolds();
    }
    await settle();
    log.push('(main answers everything)');
    alwaysHolds();
    settledHolds();
  } catch (error) {
    if (!(error instanceof Violation)) throw error;
    failure = error;
  } finally {
    // Nothing of this run reaches the next.
    for (const pane of panes) {
      pane.tracker.release();
      workingFiles.release(pane.holder, open.get(pane.file)!);
    }
    workingFiles.retainTabs([]);
    await settle();
    ranges.dispose();
    offWorking();
    stopModule();
    store().holdTasks([]);
    await store().loadForTask(null);
    resetWindow();
  }
  return { log, failure };
}

/** The shortest ops that still break the same invariant: drop chunks, then
 *  single steps, while it does. */
async function shrink(session: Session, ops: Op[], invariant: string) {
  let best = ops;
  let last = await run(session, best);
  for (let size = Math.floor(best.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let i = 1; i + size <= best.length; ) {
      const shorter = [...best.slice(0, i), ...best.slice(i + size)];
      const result = await run(session, shorter);
      if (result.failure?.invariant === invariant) {
        best = shorter;
        last = result;
      } else i += size;
    }
  }
  return last;
}

async function check(seed: number, steps: number): Promise<string | null> {
  const { session, ops } = generate(seed, steps);
  const { failure } = await run(session, ops);
  if (!failure) return null;
  const shortest = await shrink(session, ops, failure.invariant);
  return [
    `seed ${seed} (COMMENTS_MODEL_SEED=${seed}) breaks "${failure.invariant}"`,
    `  ${session.files.join(' + ')}, ${session.tasks} task(s), ${session.comments.length} comment(s)`,
    `  comments ${session.comments.map((c, i) => `c${i + 1} ${session.files[c.file]}:${c.start}-${c.end}${c.scope === 'live' ? '' : ' (PR)'}`).join(', ')}`,
    `  empty lines ${session.files.map((f, i) => `${f}: [${session.empty[i]!.join(', ')}]`).join(', ')}`,
    ...shortest.log.map((l, i) => `  ${i + 1}. ${l}`),
    `  → ${shortest.failure?.message ?? failure.message}`,
  ].join('\n');
}

/** What one step takes at most, with room for a shrink. */
const MS_PER_STEP = 2;

describe('diff comment positions, over random sessions (D98–D100)', () => {
  beforeAll(() => {
    mainSide.db = new Database(':memory:');
    runMigrations({ hasGit: () => false });
    registerDiffCommentsIpc();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterAll(() => {
    vi.useRealTimers();
    (mainSide.db as Database.Database).close();
  });

  it(
    `hold every invariant through ${ONLY_SEED ? `seed ${ONLY_SEED}` : `${RUNS} sessions of ${STEPS} steps`}`,
    async () => {
      const seeds = ONLY_SEED ? [Number(ONLY_SEED)] : Array.from({ length: RUNS }, (_, i) => i + 1);
      for (const seed of seeds) {
        const broken = await check(seed, STEPS);
        if (broken) expect.fail(broken);
      }
    },
    Math.max(60_000, (ONLY_SEED ? 1 : RUNS) * STEPS * MS_PER_STEP),
  );
});
