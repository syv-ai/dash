import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import type { editor as monacoEditor } from 'monaco-editor';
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
 * switch, an agent moving or editing a PR draft or writing the file, a note
 * edited from a read the agent overtook, a comment removed mid-edit. It runs
 * on Monaco's real text models, the real model registry, store and range
 * trackers, and main's own diff-comments handlers and repo on an in-memory
 * database, called through one queue answered in order (the files on disk
 * are the queue's too). Every line
 * of a file is a unique token, so "the same text" is checkable: each comment
 * remembers the first and last line it was written on. A file may have one
 * empty line, often a comment's last, whose token is '' (no step makes
 * another). After every step the
 * invariants below hold, or the run fails with its seed and the shortest
 * sequence that still breaks one.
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
  /** Each file's empty line, or 0 for none. */
  empty: number[];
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
  agentMovesDraft: 1,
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
  // Most often a comment's last line, the file's last line among them.
  const empty = files.map((_, file) => {
    if (r() < 0.4) return 0;
    const ends = comments.filter((c) => c.file === file && c.scope === 'live').map((c) => c.end);
    return r() < 0.7 && ends.length ? pick(r(), ends) : int(r(), 1, LINES);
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
  /** The tokens of the first and last line it was written on. */
  first: string;
  last: string;
  text: string;
  /** A save wrote its file without its lines, or the person removed it:
   *  it is gone for good. */
  deleted: boolean;
  /** A PR draft: the lines main has it on (only an agent moves them). */
  lines?: { startLine: number; endLine: number };
}

/** A line's token, whatever an agent appended to its text. */
const token = (line: string) => line.split('~')[0]!;
/** Where `c`'s first and last lines are in `lines`, or null once deleted. */
function locate(lines: readonly string[], c: Expected) {
  const tokens = lines.map(token);
  const s = tokens.indexOf(c.first);
  const e = tokens.indexOf(c.last);
  return s < 0 || e < 0 ? null : { startLine: s + 1, endLine: e + 1 };
}

/**
 * KNOWN BUG, not fixed here: a comment of more than one line whose last line
 * gets new lines put in at its start (typing Enter or pasting lines at
 * column 1, or an undo putting deleted lines back there) keeps its last
 * line's number, so the line it was written on slides out of it. The
 * tracker's decoration ends at column 1 of the last line (`rangeTracker`'s
 * `track`) and never grows at its edges, so an insert there lands after it.
 * Seed 1 found it. Nor does an empty line in a comment follow lines put in
 * around it: Monaco cannot tell which side of an empty line's one place an
 * insert lands on. The runs avoid those edits and empty lines until they are
 * fixed, and the test below pins them.
 */
const endsAt = (t: { startLine: number; endLine: number }, line: number) =>
  t.startLine < line && t.endLine === line;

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
  knownBugsAvoided = true,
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

  // The disk, and the rows main holds.
  for (const [f, file] of session.files.entries()) {
    const base = file.split('.')[0]!;
    const lines = Array.from({ length: LINES }, (_, i) =>
      // While the empty-line bug stands, the runs that avoid known bugs
      // have no empty line.
      i + 1 === session.empty[f] && !knownBugsAvoided ? '' : `${base}${i + 1}`,
    );
    main.disk.set(abs(file), { text: lines.join('\n'), mtimeMs: 1 });
  }
  const expected: Expected[] = session.comments.map((c, i) => {
    const file = session.files[c.file]!;
    const lines = main.disk.get(abs(file))!.text.split('\n');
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
      first: lines[c.start - 1]!,
      last: lines[c.end - 1]!,
      text: row.text,
      deleted: false,
      ...(c.scope === 'live' ? {} : { lines: { startLine: c.start, endLine: c.end } }),
    };
  });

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

  const textOf = (file: string): string[] =>
    (open.get(file)?.getValue() ?? main.disk.get(abs(file))!.text).split('\n');
  const working = (file: string) =>
    expected.filter((c) => c.file === file && c.scope === 'live' && !c.deleted);
  const placed = (file: string) =>
    working(file).flatMap((c) => {
      const at = locate(textOf(file), c);
      return at ? [{ c, ...at }] : [];
    });
  const openFiles = () => session.files.filter((f) => open.has(f));

  /** Lines `a`..`b` of `file` can go in one edit without cutting a comment
   *  in two: each lies outside them, wholly inside them, or around them.
   *  (Cutting one in part has no right answer to check against.) */
  const clean = (file: string, a: number, b: number) =>
    placed(file).every(
      ({ startLine: s, endLine: e }) =>
        b < s ||
        a > e ||
        (a <= s && b >= e) ||
        // Inside it; and, while the bug stands, not up to its last line
        // (undoing that puts lines back at that line's start).
        (a > s && b < e - (knownBugsAvoided ? 1 : 0)),
    );

  // ── What the person, the editor, an agent and the disk do ──

  /** Type `count` new lines above line `before` of `file` (below the last
   *  line, past it), one of two ways: at the start of that line, or after
   *  the end of the line above it. The text is the same; the edit Monaco
   *  makes is not. */
  const type = (file: string, before: number, form: number, count: number) => {
    const model = open.get(file)!;
    const lines = Array.from({ length: count }, () => `n${++typed}`);
    const atStart =
      before === 1 ||
      (form < 0.5 &&
        before <= model.getLineCount() &&
        !(knownBugsAvoided && placed(file).some((t) => endsAt(t, before))));
    const at = atStart
      ? { line: before, column: 1 }
      : { line: before - 1, column: model.getLineMaxColumn(before - 1) };
    const text = atStart
      ? lines.map((l) => `${l}\n`).join('')
      : lines.map((l) => `\n${l}`).join('');
    const range = {
      startLineNumber: at.line,
      startColumn: at.column,
      endLineNumber: at.line,
      endColumn: at.column,
    };
    model.pushStackElement();
    model.pushEditOperations([], [{ range, text }], () => null);
    model.pushStackElement();
    const how = atStart ? 'at its start' : 'after the line above';
    return `type ${count} line(s) above line ${before} of ${file} (${how})`;
  };
  const remove = (file: string, a: number, b: number) => {
    const model = open.get(file)!;
    model.pushStackElement();
    model.pushEditOperations(
      [],
      [
        {
          range: { startLineNumber: a, startColumn: 1, endLineNumber: b + 1, endColumn: 1 },
          text: '',
        },
      ],
      () => null,
    );
    model.pushStackElement();
    return `delete lines ${a}-${b} of ${file}`;
  };

  /** The editor saves `file`. */
  const save = (file: string, { overwrite = false, fails = false } = {}) =>
    void workingFiles.save(
      open.get(file)!,
      (content, expected) => main.writeFile(abs(file), content, expected, fails),
      {
        ...(overwrite ? { overwrite: stampOf(main.disk.get(abs(file))!) } : {}),
        // The reference: a comment whose lines the saved text lacks is gone.
        written: (content) => {
          for (const c of working(file)) if (!locate(content.split('\n'), c)) c.deleted = true;
        },
      },
    );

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
        const options = placed(file).flatMap((t) => {
          const wide = [t.startLine - (p2 < 0.3 ? 1 : 0), t.endLine + (p3 < 0.3 ? 1 : 0)] as const;
          return [wide, [t.startLine, t.endLine] as const]
            .filter(([a, b]) => a >= 1 && b < last && clean(file, a, b))
            .slice(0, 1)
            .map(([a, b]) => ({ id: t.c.id, a, b }));
        });
        if (!options.length) return null;
        const { id, a, b } = pick(p1, options);
        return `${remove(file, a, b)} [${id}'s lines]`;
      }
      case 'deleteLines': {
        const file = anOpenFile();
        if (!file) return null;
        const last = open.get(file)!.getLineCount();
        const a = int(p1, 1, last - 1);
        const b = Math.min(a + int(p2, 0, 1), last - 1);
        return clean(file, a, b) ? remove(file, a, b) : null;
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
        const disk = await readDisk(file);
        workingFiles.load(abs(file), disk.text, disk.stamp, true);
        return `reload ${file} from disk`;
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
        lines[i] = `${token(lines[i]!)}~${++typed}`;
        disk.text = lines.join('\n');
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
      const onDisk = locate(main.disk.get(abs(c.file))!.text.split('\n'), c);
      holds(
        'main has each comment on the lines of its text on disk',
        !!onDisk && row!.startLine === onDisk.startLine && row!.endLine === onDisk.endLine,
        () =>
          `${c.id} (${c.first}..${c.last}) at ${row!.startLine}-${row!.endLine} in main, ` +
          `${onDisk ? `${onDisk.startLine}-${onDisk.endLine}` : 'nowhere'} on disk`,
      );
    }

    const { byTask } = store();
    for (const taskId of Object.keys(byTask)) {
      const shownRows = Object.values(byTask[taskId]!).flat();
      for (const c of expected.filter((e) => e.taskId === taskId && !e.deleted)) {
        const row = shownRows.find((r) => r.id === c.id);
        const want = c.lines ?? locate(textOf(c.file), c);
        holds(
          'the store shows each comment where its buffer has its text',
          want ? !!row && row.startLine === want.startLine && row.endLine === want.endLine : !row,
          () =>
            `${c.id} (${c.first}..${c.last}) shown at ${row ? `${row.startLine}-${row.endLine}` : 'nowhere'}, ` +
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
async function shrink(session: Session, ops: Op[], invariant: string, knownBugsAvoided: boolean) {
  let best = ops;
  let last = await run(session, best, knownBugsAvoided);
  for (let size = Math.floor(best.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let i = 1; i + size <= best.length; ) {
      const shorter = [...best.slice(0, i), ...best.slice(i + size)];
      const result = await run(session, shorter, knownBugsAvoided);
      if (result.failure?.invariant === invariant) {
        best = shorter;
        last = result;
      } else i += size;
    }
  }
  return last;
}

async function check(seed: number, steps: number, knownBugsAvoided = true): Promise<string | null> {
  const { session, ops } = generate(seed, steps);
  const { failure } = await run(session, ops, knownBugsAvoided);
  if (!failure) return null;
  const shortest = await shrink(session, ops, failure.invariant, knownBugsAvoided);
  return [
    `seed ${seed} (COMMENTS_MODEL_SEED=${seed}) breaks "${failure.invariant}"`,
    `  ${session.files.join(' + ')}, ${session.tasks} task(s), ${session.comments.length} comment(s)`,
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

  // Some run breaks this invariant, and only this one: a harness that
  // crashes fails here rather than passing as the known bugs.
  it('KNOWN BUGS: lines put in at an empty line or the start of a comment’s last line move it off its lines', async () => {
    let broken: string | null = null;
    for (let seed = 1; !broken && seed <= RUNS; seed++) broken = await check(seed, STEPS, false);
    expect(broken).toContain('breaks "the store shows each comment where its buffer has its text"');
  });
});
