import { promises as fs } from 'fs';
import path from 'path';
import {
  blameFileAt,
  listDirectoryEntries,
  readFileAtRevision,
  readStagedFile,
  withinGitRepo,
} from '@main/services/git';
import { writeFileAtomicAsync } from '@main/utils/atomicWrite';
import { IpcError } from '@main/utils/errors';
import type {
  BlameLine,
  DirEntry,
  EditorReadBranchResult,
  EditorReadCommitResult,
  EditorReadWorkingResult,
  EditorWriteResult,
} from '@shared/editor';
import {
  resolveEditorPath,
  resolveInsideCwd,
  resolveReadableInsideCwd,
  safeRealpath,
} from './editorPaths';
import { outsideRoots } from './editorRoots';

/** Larger than this, the editor shows no text for a file. */
const LARGE_FILE_BYTES = 5 * 1024 * 1024;

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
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

/** Monaco's language id for `filePath`; '' when it has none. */
function detectLanguage(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return LANGUAGE_BY_EXTENSION[ext] || '';
}

function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8000);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/** `abs` relative to the worktree's real path, as git names it. */
function worktreeRelativePath(cwd: string, abs: string): string {
  const cwdAbs = path.resolve(cwd);
  let cwdReal = cwdAbs;
  try {
    cwdReal = safeRealpath(cwdAbs);
  } catch {
    /* cwdAbs is fine */
  }
  return path.relative(cwdReal, abs);
}

/** An absolute path names an outside folder (a scratchpad, memory), so only
 *  then are the task's outside roots worth looking up. */
const rootsFor = async (cwd: string, filePath: string) =>
  path.isAbsolute(filePath) ? outsideRoots(cwd) : [];

type WorkingFile = Omit<EditorReadWorkingResult, 'originalContent' | 'language'>;

/** The file on disk, for a diff's working side. Refuses a directory (a stale
 *  tab, a racing rename) as `IS_DIRECTORY`; a missing file reads as empty. */
async function readWorkingFile(abs: string, filePath: string): Promise<WorkingFile> {
  const file: WorkingFile = {
    workingContent: null,
    mtimeMs: 0,
    sizeBytes: 0,
    isBinary: false,
    isLargeFile: false,
  };
  try {
    const stat = await fs.stat(abs);
    if (stat.isDirectory()) throw new IpcError(`${filePath} is a directory`, 'IS_DIRECTORY');
    file.mtimeMs = stat.mtimeMs;
    file.sizeBytes = stat.size;
    if (stat.size > LARGE_FILE_BYTES) {
      file.isLargeFile = true;
    } else {
      const buf = await fs.readFile(abs);
      if (isBinaryBuffer(buf)) file.isBinary = true;
      else file.workingContent = buf.toString('utf8');
    }
  } catch (err: unknown) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err;
  }
  return file;
}

/** A working file against HEAD or the index. A file outside the worktree, or
 *  in a plain folder (no repository), has no git: the file on disk is the
 *  original, so only unsaved edits show as changes. */
export async function readWorking(
  cwd: string,
  filePath: string,
  ref: 'HEAD' | 'index',
): Promise<EditorReadWorkingResult> {
  const resolved = resolveEditorPath(cwd, filePath, await rootsFor(cwd, filePath), 'read');
  const { abs } = resolved;
  const plain = resolved.plain || !withinGitRepo(cwd);
  let originalContent = '';
  if (!plain) {
    const rel = worktreeRelativePath(cwd, abs);
    originalContent =
      ref === 'HEAD' ? await readFileAtRevision(cwd, 'HEAD', rel) : await readStagedFile(cwd, rel);
  }
  const working = await readWorkingFile(abs, filePath);
  if (plain) originalContent = working.workingContent ?? '';
  return { originalContent, ...working, language: detectLanguage(filePath) };
}

/** A file at `hash` against `base` (a PR's merge-base) or else its parent. A
 *  root commit has no parent, so every file is then an addition. */
export async function readCommitFile(
  cwd: string,
  filePath: string,
  hash: string,
  base?: string,
): Promise<EditorReadCommitResult> {
  const rel = worktreeRelativePath(cwd, resolveInsideCwd(cwd, filePath));
  const originalContent = await readFileAtRevision(cwd, base ?? `${hash}~1`, rel);
  const modifiedContent = await readFileAtRevision(cwd, hash, rel);
  const modifiedBuf = Buffer.from(modifiedContent, 'utf8');
  const isLargeFile = modifiedBuf.length > LARGE_FILE_BYTES;
  return {
    originalContent,
    modifiedContent,
    isBinary: !isLargeFile && isBinaryBuffer(modifiedBuf),
    isLargeFile,
    language: detectLanguage(filePath),
  };
}

/** A file at `base` (left) and on disk (right): a live PR view, whose right
 *  side saves through `writeWorking` like any working file. */
export async function readAgainstBase(
  cwd: string,
  filePath: string,
  base: string,
): Promise<EditorReadBranchResult> {
  const abs = resolveReadableInsideCwd(cwd, filePath);
  const originalContent = await readFileAtRevision(cwd, base, worktreeRelativePath(cwd, abs));
  const working = await readWorkingFile(abs, filePath);
  return { originalContent, ...working, language: detectLanguage(filePath) };
}

/** Each line's blame for a worktree file, at `ref` or else as it stands. */
export async function blameFile(
  cwd: string,
  filePath: string,
  ref: string | null,
): Promise<BlameLine[]> {
  return blameFileAt(cwd, worktreeRelativePath(cwd, resolveInsideCwd(cwd, filePath)), ref);
}

/**
 * Save `content` over the file the editor read, atomically, unless it changed
 * on disk since (`expected` is what the read saw; 0/0 for a file that wasn't
 * there): then it answers stale with what is there now, and writes nothing.
 */
export async function writeWorking(
  cwd: string,
  filePath: string,
  content: string,
  expected: { mtimeMs: number; sizeBytes: number },
): Promise<EditorWriteResult> {
  const { abs } = resolveEditorPath(cwd, filePath, await rootsFor(cwd, filePath), 'write');
  // The rename puts a new file in place, so an existing file's mode (a
  // script's +x) is carried over by hand; a new file takes the umask's default.
  let mode: number | undefined;
  try {
    const stat = await fs.stat(abs);
    if (stat.mtimeMs !== expected.mtimeMs || stat.size !== expected.sizeBytes) {
      return { ok: false, stale: true, currentMtimeMs: stat.mtimeMs, currentSizeBytes: stat.size };
    }
    mode = stat.mode & 0o7777;
  } catch (err: unknown) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err;
    if (expected.mtimeMs !== 0 || expected.sizeBytes !== 0) {
      return { ok: false, stale: true, currentMtimeMs: 0, currentSizeBytes: 0 };
    }
  }
  await writeFileAtomicAsync(abs, content, { mode });
  const stat = await fs.stat(abs);
  return { ok: true, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
}

/** One directory's entries inside the worktree, for a folder the tree lists
 *  lazily (ignored, or a symlink). */
export async function listDirectory(cwd: string, dirPath: string): Promise<DirEntry[]> {
  return listDirectoryEntries(resolveReadableInsideCwd(cwd, dirPath));
}
