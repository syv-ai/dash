import { handle } from './handle';
import { z } from 'zod';
import { promises as fs } from 'fs';
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { IpcError } from './validate';
import { release, watchFor } from '@main/utils/senderWatches';
import {
  parseBlameIncremental,
  unwatchWorkingTree,
  watchWorkingTree,
  listPlainFolder,
  withinGitRepo,
} from '@main/services/git';
import {
  outsideRoots,
  readPreviewImages,
  resolveEditorPath,
  resolveInsideCwd,
  resolveReadableInsideCwd,
  safeRealpath,
} from '@main/services/editor';
import type {
  DirEntry,
  EditorCommitListItem,
  FileChange,
  FileChangeStatus,
  IpcResponse,
  RepoListing,
} from '@shared/types';

const execFileAsync = promisify(execFile);
const LARGE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Refuse to read a directory as a file (a stale tab, a racing rename). */
function assertNotDirectory(stat: { isDirectory(): boolean }, filePath: string): void {
  if (stat.isDirectory()) throw new IpcError(`${filePath} is a directory`, 'IS_DIRECTORY');
}

export function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8000);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function detectLanguage(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    py: 'python',
    pyi: 'python',
    rb: 'ruby',
    go: 'go',
    rs: 'rust',
    java: 'java',
    kt: 'kotlin',
    swift: 'swift',
    css: 'css',
    scss: 'scss',
    html: 'html',
    json: 'json',
    jsonc: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    md: 'markdown',
    sql: 'sql',
    sh: 'shell',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    hpp: 'cpp',
    cs: 'csharp',
    php: 'php',
    lua: 'lua',
  };
  return map[ext] || '';
}

/** Read a file at a git revision. Returns '' when missing (untracked / new file
 *  in the working tree, or absent from the parent of an added commit). */
async function gitShow(cwd: string, revisionPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['show', revisionPath], {
      cwd,
      maxBuffer: LARGE_FILE_BYTES * 2,
      timeout: 15000,
    });
    return stdout;
  } catch {
    return '';
  }
}

function statusFromGitCode(code: string): FileChangeStatus {
  // git diff-tree --name-status emits A, M, D, R<score>, C<score>, T.
  if (code.startsWith('A')) return 'added';
  if (code.startsWith('D')) return 'deleted';
  if (code.startsWith('R')) return 'renamed';
  if (code.startsWith('C')) return 'renamed'; // treat copy like rename for UX
  return 'modified';
}

/** Whether `abs` is a directory, following symlinks (a broken link isn't). */
async function isDirectoryFollowingLinks(abs: string): Promise<boolean> {
  try {
    return (await fs.stat(abs)).isDirectory();
  } catch {
    return false;
  }
}

/** Split `paths` (relative to `cwd`) into files and directories, following
 *  symlinks: git lists a symlinked directory as one file-like entry. */
export async function splitDirectories(cwd: string, paths: string[]): Promise<RepoListing> {
  const isDir = await Promise.all(paths.map((p) => isDirectoryFollowingLinks(path.join(cwd, p))));
  return {
    files: paths.filter((_, i) => !isDir[i]),
    dirs: paths.filter((_, i) => isDir[i]),
  };
}

const SYMLINK_MODE = '120000';

const shaSchema = z.string().regex(/^[0-9a-f]{4,64}$/i);

/** Which tree `editor:listRepoFiles` lists: the working copy or a commit's. */
const repoSourceSchema = z.discriminatedUnion('kind', [
  z.looseObject({ kind: z.literal('working') }),
  z.looseObject({ kind: z.literal('commit'), hash: z.string() }),
]);

/** Parse `git ls-files -s -z` (`<mode> <object> <stage>\t<path>\0`): each
 *  path once (a conflicted file has a line per stage), flagged when git
 *  stores it as a symlink. */
export function parseLsFilesStageZ(out: string): { path: string; symlink: boolean }[] {
  const seen = new Map<string, boolean>();
  for (const record of out.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const p = record.slice(tab + 1);
    if (!seen.has(p)) seen.set(p, record.startsWith(SYMLINK_MODE));
  }
  return Array.from(seen, ([p, symlink]) => ({ path: p, symlink }));
}

/** The working tree's files: tracked + untracked, not ignored. A symlinked
 *  directory (git lists it as a file) comes back in `dirs`. Only symlinks and
 *  untracked entries are stat'ed; tracked regular files are taken as files. */
export async function listWorkingRepoFiles(cwd: string): Promise<RepoListing> {
  const tracked = parseLsFilesStageZ(
    (
      await execFileAsync('git', ['ls-files', '-s', '-z'], {
        cwd,
        maxBuffer: 50 * 1024 * 1024,
        timeout: 15000,
      })
    ).stdout,
  );
  let untracked: string[] = [];
  try {
    untracked = (
      await execFileAsync('git', ['ls-files', '-z', '--others', '--exclude-standard'], {
        cwd,
        maxBuffer: 50 * 1024 * 1024,
        timeout: 15000,
      })
    ).stdout
      .split('\0')
      .filter(Boolean);
  } catch {
    /* no untracked */
  }
  const loose = await splitDirectories(cwd, [
    ...tracked.filter((t) => t.symlink).map((t) => t.path),
    ...untracked,
  ]);
  const files = new Set([...tracked.filter((t) => !t.symlink).map((t) => t.path), ...loose.files]);
  return { files: Array.from(files).sort(), dirs: loose.dirs.sort() };
}

/** The working tree's files and, beside them, its gitignored ones, read in
 *  parallel; a plain folder (no repository) walked instead, with no git. */
async function listWorkingTree(cwd: string): Promise<RepoListing> {
  if (!withinGitRepo(cwd)) return listPlainFolder(cwd);
  const [listing, ignored] = await Promise.all([
    listWorkingRepoFiles(cwd),
    listIgnoredRepoFiles(cwd),
  ]);
  return { ...listing, ignored };
}

/**
 * Gitignored paths in the working tree. `--directory` collapses a fully-ignored
 * directory (e.g. `node_modules/`, `dist/`) to one entry instead of listing every
 * file inside it, so the tree stays usable; those come back in `dirs`, for the
 * tree to list lazily. Best-effort: a repo with no ignores (or a git error)
 * yields an empty listing.
 */
export async function listIgnoredRepoFiles(cwd: string): Promise<RepoListing> {
  let out: string;
  try {
    out = (
      await execFileAsync(
        'git',
        ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
        { cwd, maxBuffer: 50 * 1024 * 1024, timeout: 15000 },
      )
    ).stdout;
  } catch {
    return { files: [], dirs: [] };
  }
  const entries = parseIgnoredListingZ(out);
  // An ignored symlink to a directory has no trailing slash: stat those.
  const loose = await splitDirectories(
    cwd,
    entries.filter((e) => !e.dir).map((e) => e.path),
  );
  return {
    files: loose.files,
    dirs: [...entries.filter((e) => e.dir).map((e) => e.path), ...loose.dirs].sort(),
  };
}

/**
 * Parse `git ls-files -z --others --ignored --exclude-standard --directory`.
 * A collapsed directory carries a trailing slash: it's stripped and the entry
 * flagged `dir`. Git lists a collapsed directory *and* its children when the
 * directory holds a nested repository (every Dash project does:
 * `.claude/worktrees/<task>/.git`), which would render `.claude` as both a
 * file row and a folder; entries under an already-listed directory are
 * dropped so each ignored subtree is one entry.
 */
export function parseIgnoredListingZ(out: string): { path: string; dir: boolean }[] {
  const entries = out
    .split('\0')
    .filter(Boolean)
    .map((p) => ({ path: p.replace(/\/$/, ''), dir: p.endsWith('/') }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // Sorted, so a directory always precedes anything under it.
  const kept = new Set<string>();
  const result: { path: string; dir: boolean }[] = [];
  for (const e of entries) {
    let nested = false;
    for (let i = e.path.indexOf('/'); i !== -1; i = e.path.indexOf('/', i + 1)) {
      if (kept.has(e.path.slice(0, i))) {
        nested = true;
        break;
      }
    }
    if (nested || kept.has(e.path)) continue;
    kept.add(e.path);
    result.push(e);
  }
  return result;
}

/** One directory's entries for the tree, `.git` left out. Symlinks are
 *  followed to tell folders from files; nothing below is walked. */
export async function listDirectory(cwd: string, dirPath: string): Promise<DirEntry[]> {
  const abs = resolveReadableInsideCwd(cwd, dirPath);
  const entries = await fs.readdir(abs, { withFileTypes: true });
  const listed = await Promise.all(
    entries
      .filter((e) => e.name !== '.git')
      .map(async (e) => ({
        name: e.name,
        dir:
          e.isDirectory() ||
          (e.isSymbolicLink() && (await isDirectoryFollowingLinks(path.join(abs, e.name)))),
      })),
  );
  return listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

async function listCommitRepoFiles(cwd: string, hash: string): Promise<RepoListing> {
  const out = (
    await execFileAsync('git', ['ls-tree', '-r', '-z', '--name-only', hash], {
      cwd,
      maxBuffer: 50 * 1024 * 1024,
      timeout: 15000,
    })
  ).stdout;
  // A commit's symlinks are blobs (their target path): files here.
  return { files: out.split('\0').filter(Boolean).sort(), dirs: [] };
}

/** `git log --numstat`'s format for `parseCommitLog`: each commit opens with
 *  \x1e, its fields split by \x1f (the body, which can hold newlines, last),
 *  and \x1d closes them before its numstat rows. */
export const COMMIT_LOG_FORMAT = '%x1e%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%b%x1d';

/** The lines a commit's numstat rows add up to: `<adds>\t<dels>\t<path>`,
 *  binary files ('-') counting 0. Numbers only, so locale-independent. */
function numstatTotals(rows: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of rows.split('\n')) {
    const [adds, dels, path] = line.split('\t');
    if (path === undefined) continue;
    additions += parseInt(adds!, 10) || 0;
    deletions += parseInt(dels!, 10) || 0;
  }
  return { additions, deletions };
}

/** Parse `git log --numstat --format=COMMIT_LOG_FORMAT`: one git call for the
 *  commits and their line totals. A merge carries no numstat and stays 0/0. */
export function parseCommitLog(stdout: string): EditorCommitListItem[] {
  const commits: EditorCommitListItem[] = [];
  for (const record of stdout.split('\x1e')) {
    const end = record.indexOf('\x1d');
    if (end < 0) continue;
    const parts = record.slice(0, end).split('\x1f');
    if (parts.length < 6) continue;
    commits.push({
      hash: parts[0]!,
      shortHash: parts[1]!,
      authorName: parts[2] || '',
      authorDate: parseInt(parts[3]!, 10) || 0,
      subject: parts[4] || '',
      body: parts.slice(5).join('\x1f').trim(),
      ...numstatTotals(record.slice(end + 1)),
    });
  }
  return commits;
}

/** Git object specs (`<rev>:<path>`) and pathspecs require forward slashes.
 *  On Windows, path.relative() yields '\\' separators, which make
 *  `git show HEAD:sub\file` fail and return '' — rendering the whole file as
 *  added in the diff view. Gated to Windows on purpose: there '\\' is never a
 *  legal filename character so converting it is unambiguous, whereas on POSIX a
 *  backslash IS a valid character in a filename and must be left untouched. */
export function toGitPath(relPath: string): string {
  return process.platform === 'win32' ? relPath.replace(/\\/g, '/') : relPath;
}

export function registerEditorIpc(): void {
  // ── editor:readWorking ────────────────────────────────────────
  handle(
    'editor:readWorking',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        ref: z.enum(['HEAD', 'index']),
      }),
    ],
    async (_event, args) => {
      const resolved = resolveEditorPath(
        args.cwd,
        args.filePath,
        path.isAbsolute(args.filePath) ? await outsideRoots(args.cwd) : [],
        'read',
      );
      const { abs } = resolved;
      // A file outside the worktree, or in a plain folder (no repository): no git.
      const plain = resolved.plain || !withinGitRepo(args.cwd);
      let originalContent = '';
      if (!plain) {
        const cwdAbs = path.resolve(args.cwd);
        let cwdReal = cwdAbs;
        try {
          cwdReal = safeRealpath(cwdAbs);
        } catch {
          /* cwdAbs is fine */
        }
        const relForGit = toGitPath(path.relative(cwdReal, abs));
        const spec = args.ref === 'HEAD' ? `HEAD:${relForGit}` : `:0:${relForGit}`;
        originalContent = await gitShow(args.cwd, spec);
      }

      let workingContent: string | null = null;
      let mtimeMs = 0;
      let sizeBytes = 0;
      let isBinary = false;
      let isLargeFile = false;

      try {
        const stat = await fs.stat(abs);
        assertNotDirectory(stat, args.filePath);
        mtimeMs = stat.mtimeMs;
        sizeBytes = stat.size;
        if (stat.size > LARGE_FILE_BYTES) {
          isLargeFile = true;
        } else {
          const buf = await fs.readFile(abs);
          if (isBinaryBuffer(buf)) {
            isBinary = true;
          } else {
            workingContent = buf.toString('utf8');
          }
        }
      } catch (err: unknown) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
        // workingContent stays null — file deleted on disk.
      }

      // A plain file (scratchpad, memory, a plain folder's) has no HEAD to compare with: the
      // file as it is on disk is the original, so only unsaved edits show as changes.
      if (plain) originalContent = workingContent ?? '';

      return {
        success: true,
        data: {
          originalContent,
          workingContent,
          mtimeMs,
          sizeBytes,
          isBinary,
          isLargeFile,
          language: detectLanguage(args.filePath),
        },
      };
    },
  );

  // ── editor:readCommit ─────────────────────────────────────────
  handle(
    'editor:readCommit',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        hash: z.string(),
        base: z.string().optional(),
      }),
    ],
    async (_event, args) => {
      const abs = resolveInsideCwd(args.cwd, args.filePath);
      const cwdAbs = path.resolve(args.cwd);
      let cwdReal = cwdAbs;
      try {
        cwdReal = safeRealpath(cwdAbs);
      } catch {
        /* cwdAbs is fine */
      }
      const relForGit = toGitPath(path.relative(cwdReal, abs));

      // Try `base` (a PR's merge-base) or else the parent for original. If the
      // hash has no parent (root commit), gitShow falls through to '' — every
      // file is then an addition.
      const original = await gitShow(args.cwd, `${args.base ?? `${args.hash}~1`}:${relForGit}`);
      const modified = await gitShow(args.cwd, `${args.hash}:${relForGit}`);

      const modifiedBuf = Buffer.from(modified, 'utf8');
      const isLargeFile = modifiedBuf.length > LARGE_FILE_BYTES;
      const isBinary = !isLargeFile && isBinaryBuffer(modifiedBuf);

      return {
        success: true,
        data: {
          originalContent: original,
          modifiedContent: modified,
          isBinary,
          isLargeFile,
          language: detectLanguage(args.filePath),
        },
      };
    },
  );

  // ── editor:blame ──────────────────────────────────────────────
  handle(
    'editor:blame',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        ref: z.string().nullable(),
      }),
    ],
    async (_event, args) => {
      const abs = resolveInsideCwd(args.cwd, args.filePath);
      const cwdAbs = path.resolve(args.cwd);
      let cwdReal = cwdAbs;
      try {
        cwdReal = safeRealpath(cwdAbs);
      } catch {
        /* cwdAbs is fine */
      }
      const relForGit = toGitPath(path.relative(cwdReal, abs));
      const blameArgs = [
        'blame',
        '--incremental',
        ...(args.ref ? [args.ref] : []),
        '--',
        relForGit,
      ];

      let stdout = '';
      try {
        ({ stdout } = await execFileAsync('git', blameArgs, {
          cwd: args.cwd,
          maxBuffer: LARGE_FILE_BYTES,
          timeout: 15000,
        }));
      } catch {
        // Untracked / new / binary / unreadable files have no blame.
        return { success: true, data: { lines: [] } };
      }
      return { success: true, data: { lines: parseBlameIncremental(stdout) } };
    },
  );

  // ── editor:writeWorking ───────────────────────────────────────
  handle(
    'editor:writeWorking',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        content: z.string(),
        expectedMtimeMs: z.number(),
        expectedSizeBytes: z.number(),
      }),
    ],
    async (_event, args) => {
      const { abs } = resolveEditorPath(
        args.cwd,
        args.filePath,
        path.isAbsolute(args.filePath) ? await outsideRoots(args.cwd) : [],
        'write',
      );

      try {
        const stat = await fs.stat(abs);
        if (stat.mtimeMs !== args.expectedMtimeMs || stat.size !== args.expectedSizeBytes) {
          return {
            success: true,
            data: {
              ok: false,
              stale: true,
              currentMtimeMs: stat.mtimeMs,
              currentSizeBytes: stat.size,
            },
          };
        }
      } catch (err: unknown) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
        if (args.expectedMtimeMs !== 0 || args.expectedSizeBytes !== 0) {
          return {
            success: true,
            data: {
              ok: false,
              stale: true,
              currentMtimeMs: 0,
              currentSizeBytes: 0,
            },
          };
        }
      }

      const dir = path.dirname(abs);
      const base = path.basename(abs);
      const rand = Math.floor(Math.random() * 0xffffffff).toString(16);
      const tmp = path.join(dir, `.${base}.dash-tmp-${rand}`);
      await fs.writeFile(tmp, args.content, { encoding: 'utf8', mode: 0o644 });
      try {
        await fs.rename(tmp, abs);
      } catch (err) {
        await fs.unlink(tmp).catch(() => {});
        throw err;
      }

      const stat = await fs.stat(abs);
      return {
        success: true,
        data: { ok: true, mtimeMs: stat.mtimeMs, sizeBytes: stat.size },
      };
    },
  );

  // ── editor:listCommits ────────────────────────────────────────
  handle(
    'editor:listCommits',
    [
      z.looseObject({
        cwd: z.string(),
        limit: z.number().optional(),
        range: z.object({ base: shaSchema, head: shaSchema }).optional(),
      }),
    ],
    async (_event, args): Promise<IpcResponse<EditorCommitListItem[]>> => {
      const limit = args.limit ?? 50;
      // HEAD's history, or a PR's commits (base..head, both present locally).
      const rev = args.range ? `${args.range.base}..${args.range.head}` : 'HEAD';
      const { stdout } = await execFileAsync(
        'git',
        ['log', '--numstat', `--max-count=${limit}`, `--format=${COMMIT_LOG_FORMAT}`, rev],
        { cwd: args.cwd, maxBuffer: 5 * 1024 * 1024, timeout: 15000 },
      );
      return { success: true, data: parseCommitLog(stdout) };
    },
  );

  // ── editor:listFilesInCommit ──────────────────────────────────
  handle(
    'editor:listFilesInCommit',
    [z.looseObject({ cwd: z.string(), hash: z.string(), base: z.string().optional() })],
    async (_event, args) => {
      // Against `base` when given (a PR's merge-base), else the parent.
      let base = args.base ?? `${args.hash}~1`;
      if (!args.base) {
        try {
          await execFileAsync('git', ['rev-parse', '--verify', `${args.hash}~1`], {
            cwd: args.cwd,
            timeout: 5000,
          });
        } catch {
          base = EMPTY_TREE;
        }
      }

      const nameStatusOut = (
        await execFileAsync(
          'git',
          ['diff-tree', '--no-commit-id', '-r', '--name-status', base, args.hash],
          { cwd: args.cwd, maxBuffer: 5 * 1024 * 1024, timeout: 15000 },
        )
      ).stdout;

      const numStatOut = (
        await execFileAsync(
          'git',
          ['diff-tree', '--no-commit-id', '-r', '--numstat', base, args.hash],
          { cwd: args.cwd, maxBuffer: 5 * 1024 * 1024, timeout: 15000 },
        )
      ).stdout;

      const stats = new Map<string, { additions: number; deletions: number }>();
      for (const line of numStatOut.split('\n')) {
        if (!line.trim()) continue;
        const [adds, dels, ...pathParts] = line.split('\t');
        const p = pathParts.join('\t');
        if (!p) continue;
        stats.set(p, {
          additions: adds === '-' ? 0 : parseInt(adds ?? '', 10) || 0,
          deletions: dels === '-' ? 0 : parseInt(dels ?? '', 10) || 0,
        });
      }

      const files: FileChange[] = [];
      for (const line of nameStatusOut.split('\n')) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        const code = parts[0]!;
        const status = statusFromGitCode(code);
        const filePath = parts[parts.length - 1]!;
        const oldPath = code.startsWith('R') || code.startsWith('C') ? parts[1] : undefined;
        const stat = stats.get(filePath) ?? { additions: 0, deletions: 0 };
        files.push({
          path: filePath,
          status,
          staged: true,
          additions: stat.additions,
          deletions: stat.deletions,
          oldPath,
        });
      }
      return { success: true, data: files };
    },
  );

  // ── editor:listRepoFiles ──────────────────────────────────────
  // Every file in the repo for the given source (used to render a full repo
  // tree with diff indicators overlaid). Working: tracked + untracked, with
  // the gitignored ones beside them (read together, so the tree shows them
  // at once). Commit: every file at that revision.
  handle(
    'editor:listRepoFiles',
    [z.looseObject({ cwd: z.string(), source: repoSourceSchema })],
    async (_event, args) => {
      const listing =
        args.source.kind === 'working'
          ? await listWorkingTree(args.cwd)
          : await listCommitRepoFiles(args.cwd, args.source.hash);
      return { success: true, data: listing };
    },
  );

  // ── editor:readImages ─────────────────────────────────────────
  // A rendered preview's local images, for it to inline (`previewImages.ts`).
  handle(
    'editor:readImages',
    [z.looseObject({ cwd: z.string(), paths: z.array(z.string()) })],
    async (_event, args) => {
      const outside = args.paths.some((p) => path.isAbsolute(p))
        ? await outsideRoots(args.cwd)
        : [];
      return { success: true, data: await readPreviewImages(args.cwd, args.paths, outside) };
    },
  );

  // ── editor:watchTree / editor:unwatchTree ─────────────────────
  // The all-files tree is showing `cwd`: 'editor:treeChanged' tells it when a
  // file or folder under it comes, goes or is renamed, so its listings reload.
  // Held per page (`senderWatches`): the page ref-counts its own trees, and a
  // reload or a closed window lets go of its folders.
  handle('editor:watchTree', [z.looseObject({ cwd: z.string() })], (event, args) => {
    watchFor(event.sender, `tree:${args.cwd}`, () => {
      watchWorkingTree(args.cwd);
      return () => unwatchWorkingTree(args.cwd);
    });
    return { success: true };
  });
  handle('editor:unwatchTree', [z.looseObject({ cwd: z.string() })], (event, args) => {
    release(event.sender, `tree:${args.cwd}`);
    return { success: true };
  });

  // ── editor:listDir ────────────────────────────────────────────
  // One directory's entries, when the tree expands a folder git lists as one
  // entry (ignored, or a symlink).
  handle(
    'editor:listDir',
    [z.looseObject({ cwd: z.string(), dirPath: z.string() })],
    async (_event, args) => {
      return { success: true, data: await listDirectory(args.cwd, args.dirPath) };
    },
  );

  // ── editor:readAgainstBase ────────────────────────────────────
  // Left = git show <base>:<path>; right = working tree on disk. Edits to
  // the right side go through editor:writeWorking unchanged.
  handle(
    'editor:readAgainstBase',
    [z.looseObject({ cwd: z.string(), filePath: z.string(), base: z.string() })],
    async (_event, args) => {
      const abs = resolveReadableInsideCwd(args.cwd, args.filePath);
      const cwdAbs = path.resolve(args.cwd);
      let cwdReal = cwdAbs;
      try {
        cwdReal = safeRealpath(cwdAbs);
      } catch {
        /* cwdAbs is fine */
      }
      const relForGit = toGitPath(path.relative(cwdReal, abs));
      const originalContent = await gitShow(args.cwd, `${args.base}:${relForGit}`);

      let workingContent: string | null = null;
      let mtimeMs = 0;
      let sizeBytes = 0;
      let isBinary = false;
      let isLargeFile = false;

      try {
        const stat = await fs.stat(abs);
        assertNotDirectory(stat, args.filePath);
        mtimeMs = stat.mtimeMs;
        sizeBytes = stat.size;
        if (stat.size > LARGE_FILE_BYTES) {
          isLargeFile = true;
        } else {
          const buf = await fs.readFile(abs);
          if (isBinaryBuffer(buf)) {
            isBinary = true;
          } else {
            workingContent = buf.toString('utf8');
          }
        }
      } catch (err: unknown) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
        // workingContent stays null — file deleted on disk relative to base.
      }

      return {
        success: true,
        data: {
          originalContent,
          workingContent,
          mtimeMs,
          sizeBytes,
          isBinary,
          isLargeFile,
          language: detectLanguage(args.filePath),
        },
      };
    },
  );
}
