import { promises as fs } from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import {
  CONTENT_MAX_FILES,
  CONTENT_MAX_MATCHES,
  CONTENT_MAX_PER_FILE,
  CONTENT_PREVIEW_CHARS,
  type FileContentMatch,
  type FileContentSearch,
} from '@shared/search';
import { matchRanges } from '@shared/textMatch';
import { IpcError } from '@main/utils/errors';
import { latestPerKey } from '@main/utils/latestPerKey';
import { gitHost } from './GitHost';
import { hasGit } from './gitPresence';
import { listPlainFolder } from './plainFolder';
import { readRefusal } from './personsFile';

/** git grep's output is cut here; what came before it still lists, as `truncated`. */
const GREP_MAX_BUFFER = 4 * 1024 * 1024;
const SEARCH_TIMEOUT_MS = 10_000;
/**
 * The most characters of pathspecs git is given; past it, git searches
 * everything and main keeps the asked paths. Windows caps a command line near
 * 32 K characters, the rest of git's arguments and the query included.
 */
const PATHSPEC_MAX_CHARS = 24_000;
/** A plain folder's file past this size is not read. */
const PLAIN_FILE_MAX_BYTES = 1024 * 1024;
/** A NUL in this much of a file's start makes it binary, as git judges. */
const BINARY_SNIFF_BYTES = 8192;
/** How far before its match a cut preview starts. */
const PREVIEW_LEAD_CHARS = 80;
/** execFile's code for output past `maxBuffer`; the run is killed with what it printed so far. */
const MAX_BUFFER_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

/** A line as a match row shows it: cut round its first match when long. */
function matchOf(line: number, text: string, query: string): FileContentMatch {
  const plain = text.endsWith('\r') ? text.slice(0, -1) : text;
  // git folds case its own way: a line it matched that JavaScript can't place shows unmarked.
  const first = matchRanges(plain, query)[0] ?? { start: 0, end: 0 };
  const from =
    plain.length <= CONTENT_PREVIEW_CHARS ? 0 : Math.max(0, first.start - PREVIEW_LEAD_CHARS);
  return {
    line,
    column: first.start + 1,
    preview: plain.slice(from, from + CONTENT_PREVIEW_CHARS),
    start: first.start - from,
    end: Math.min(first.end - from, CONTENT_PREVIEW_CHARS),
  };
}

/** Matching lines gathered file by file under the caps; `add` is false once they are reached. */
function collector(query: string) {
  const files: FileContentSearch['files'] = [];
  let total = 0;
  let truncated = false;
  return {
    add(file: string, line: number, text: string): boolean {
      let hit = files.at(-1);
      if (hit?.path !== file) {
        if (files.length >= CONTENT_MAX_FILES) {
          truncated = true;
          return false;
        }
        hit = { path: file, matches: [] };
        files.push(hit);
      }
      if (hit.matches.length >= CONTENT_MAX_PER_FILE) {
        truncated = true;
        return true;
      }
      hit.matches.push(matchOf(line, text, query));
      if (++total >= CONTENT_MAX_MATCHES) {
        truncated = true;
        return false;
      }
      return true;
    },
    result(cut = false): FileContentSearch {
      return { files, truncated: truncated || cut };
    },
  };
}

/**
 * Parse `git grep -n --column -z`: each matching line is
 * `<path>\0<line>\0<column>\0<text>\n` (git's column counts bytes, so the
 * match is placed again in the text). A record cut off by the output's end is
 * left out. `keep` drops paths a search was not asked about.
 */
export function parseGrepZ(
  stdout: string,
  query: string,
  keep: (file: string) => boolean = () => true,
): FileContentSearch {
  const hits = collector(query);
  let at = 0;
  while (at < stdout.length) {
    const pathEnd = stdout.indexOf('\0', at);
    const lineEnd = pathEnd < 0 ? -1 : stdout.indexOf('\0', pathEnd + 1);
    const columnEnd = lineEnd < 0 ? -1 : stdout.indexOf('\0', lineEnd + 1);
    const textEnd = columnEnd < 0 ? -1 : stdout.indexOf('\n', columnEnd + 1);
    if (textEnd < 0) break;
    const file = stdout.slice(at, pathEnd);
    const line = Number(stdout.slice(pathEnd + 1, lineEnd));
    at = textEnd + 1;
    if (keep(file) && !hits.add(file, line, stdout.slice(columnEnd + 1, textEnd))) break;
  }
  return hits.result();
}

/**
 * What git searches for `paths` (all when absent): the paths themselves while
 * they fit `PATHSPEC_MAX_CHARS`, else everything, with `keep` for the asked ones.
 */
export function grepScope(paths: readonly string[] | undefined): {
  pathspecs: readonly string[];
  keep: ((file: string) => boolean) | undefined;
} {
  if (!paths) return { pathspecs: ['.'], keep: undefined };
  const chars = paths.reduce((n, p) => n + p.length + 1, 0);
  if (chars <= PATHSPEC_MAX_CHARS) return { pathspecs: paths, keep: undefined };
  const asked = new Set(paths);
  return { pathspecs: ['.'], keep: (file) => asked.has(file) };
}

/**
 * The lines of the working tree's files holding `query` (a fixed string, case
 * ignored): tracked and untracked, gitignored and binary ones left out; only
 * `paths` when given. One search per `cwd` at a time: a newer one kills it.
 * `maxBuffer` is the tests' to lower.
 */
export async function searchWorkingTree(
  cwd: string,
  query: string,
  paths?: readonly string[],
  maxBuffer = GREP_MAX_BUFFER,
): Promise<FileContentSearch> {
  if (paths?.length === 0) return { files: [], truncated: false };
  const { pathspecs, keep } = grepScope(paths);
  const args = [
    '--literal-pathspecs',
    'grep',
    '-n',
    '--column',
    '-I',
    '-F',
    '-i',
    '--untracked',
    '--no-color',
    '--full-name',
    '-z',
    '-e',
    query,
    '--',
    ...pathspecs,
  ];
  try {
    const { stdout } = await gitHost.exec(args, {
      cwd,
      timeout: SEARCH_TIMEOUT_MS,
      maxBuffer,
      lane: `search:files:${cwd}`,
    });
    return parseGrepZ(stdout, query, keep);
  } catch (error) {
    const { code, stdout } = error as { code?: unknown; stdout?: string };
    // git grep exits 1 when nothing matched.
    if (code === 1) return { files: [], truncated: false };
    if (code === MAX_BUFFER_CODE && stdout !== undefined) {
      return { ...parseGrepZ(stdout, query, keep), truncated: true };
    }
    throw error;
  }
}

/** Each key's scan still going: a newer one for the key aborts it. */
const scans = latestPerKey<AbortController>((scan) => scan.abort());

/**
 * `searchWorkingTree` for a folder in no repository (a session's
 * scratchpad): its listing read file by file, a large or binary file passed
 * over. One scan per `key` at a time: a newer one makes it throw `SUPERSEDED`.
 */
export async function searchPlainFolder(
  root: string,
  query: string,
  key: string,
  paths?: readonly string[],
): Promise<FileContentSearch> {
  const scan = new AbortController();
  scans.start(key, scan);
  try {
    const asked = paths ? new Set(paths) : null;
    const { files } = await listPlainFolder(root);
    const realRoot = await fs.realpath(root);
    const hits = collector(query);
    for (const file of files) {
      if (asked && !asked.has(file)) continue;
      const text = await readText(path.join(root, file), realRoot);
      if (scan.signal.aborted) throw new IpcError('A newer search replaced it', 'SUPERSEDED');
      if (text === null) continue;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (matchRanges(lines[i]!, query).length === 0) continue;
        if (!hits.add(file, i + 1, lines[i]!)) return hits.result();
      }
    }
    return hits.result();
  } finally {
    scans.done(key, scan);
  }
}

/**
 * A file's text, or null for one too large, binary, gone, or reached through
 * a link to outside `realRoot`: a scan never reads past the folder it was
 * asked about.
 */
async function readText(abs: string, realRoot: string): Promise<string | null> {
  try {
    const real = await fs.realpath(abs);
    if (!real.startsWith(realRoot + path.sep)) return null;
    const stat = await fs.stat(real);
    if (!stat.isFile() || stat.size > PLAIN_FILE_MAX_BYTES) return null;
    const bytes = await fs.readFile(real);
    if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return null;
    return bytes.toString('utf8');
  } catch (err) {
    caught('contentSearch.read', readRefusal(err));
    return null;
  }
}

/**
 * The lines under `cwd` holding `query`: git's search in a checkout, a scan
 * of a plain folder, as Dash tells them apart (`hasGit`): a folder inside a
 * repository is plain, its paths its own.
 */
export function searchFolderContents(
  cwd: string,
  query: string,
  paths?: readonly string[],
): Promise<FileContentSearch> {
  return hasGit(cwd)
    ? searchWorkingTree(cwd, query, paths)
    : searchPlainFolder(cwd, query, `search:files:${cwd}`, paths);
}
