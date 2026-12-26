import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { MEMORY_INDEX_FILE, type MemoryEntry, type ProjectMemory } from '@shared/memory';
import type { Project } from '@shared/types';
import { homeOfProject, mainRepoRoot } from '@main/services/claude';
import { checkMemoryFrontmatter } from '@main/claudeContract/agentFileSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import type { AddedDates } from './memoryDatesRepo';
import {
  countNewMemories,
  indexLinkFiles,
  indexSize,
  isMemoryFileName,
  readFrontmatter,
  readIndex,
  readMemoryFields,
  withoutIndexLinks,
  type MemoryIndexLine,
} from './memoryFiles';

/** The one read failure that means "not there": anything else is a real error. */
function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/** What a memory is found by: whose home it is in, and where the project is. */
export type MemoryProject = Pick<Project, 'id' | 'path'>;

/**
 * A project's auto-memory folder. Claude keys it on the repository's main
 * checkout, so every linked worktree (and a monorepo subfolder) shares one
 * memory; outside git, on the path itself.
 */
export async function resolveMemoryDir(project: MemoryProject): Promise<string> {
  const root = (await mainRepoRoot(project.path)) ?? project.path;
  return path.join(homeOfProject(project.id).projectDir(root), 'memory');
}

async function readEntry(
  dir: string,
  file: string,
  indexLine: (file: string) => MemoryIndexLine,
): Promise<Omit<MemoryEntry, 'addedAt'> | null> {
  const full = path.join(dir, file);
  try {
    const [content, stat] = await Promise.all([
      fs.promises.readFile(full, 'utf8'),
      fs.promises.stat(full),
    ]);
    // Claude Code wrote it, so its frontmatter is a contract (claudeContract/).
    reportFindings(
      'memory-file',
      checkMemoryFrontmatter(readFrontmatter(content).frontmatter),
      claudeVersionFor(),
    );
    return { file, ...readMemoryFields(content, file), mtimeMs: stat.mtimeMs, ...indexLine(file) };
  } catch (err) {
    // ENOENT: deleted between readdir and read (Claude rewrites memories
    // mid-session). Anything else hides a memory that exists, so say so.
    if (!isMissing(err)) caught('projectMemory.entry', err, `${full} was not read`);
    return null;
  }
}

/**
 * Read the project's memory folder. A missing folder (or MEMORY.md) is a normal
 * state, not an error; any other read failure throws, so the Agent tab reports it
 * instead of showing an empty or unindexed memory. `addedDates` says when the
 * memories of the folder it resolves to were added.
 */
export async function readProjectMemory(
  project: MemoryProject,
  addedDates: (dir: string) => AddedDates,
): Promise<ProjectMemory> {
  const dir = await resolveMemoryDir(project);
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch (err) {
    if (isMissing(err)) {
      return { dir, exists: false, index: null, entries: [], dangling: [] };
    }
    caught('projectMemory.list', err, `${dir} was not read`);
    throw err;
  }
  const index = names.includes(MEMORY_INDEX_FILE)
    ? await fs.promises
        .readFile(path.join(dir, MEMORY_INDEX_FILE), 'utf8')
        .catch((err: unknown) => {
          if (isMissing(err)) return null;
          caught('projectMemory.index', err, `${MEMORY_INDEX_FILE} in ${dir} was not read`);
          throw err;
        })
    : null;
  const indexLine = readIndex(index ?? '');
  // After the listing, so that every memory in it is on record.
  const added = addedDates(dir);
  const entries = await Promise.all(
    names.filter(isMemoryFileName).map((file) => readEntry(dir, file, indexLine)),
  );
  return {
    dir,
    exists: true,
    index: index === null ? null : indexSize(index),
    entries: entries
      .filter((e) => e !== null)
      .map((e) => ({ ...e, addedAt: added.get(e.file) ?? null })),
    dangling: danglingLinks(index ?? '', names),
  };
}

/** The memory files `index` links to that aren't among `names`, the folder's files. */
function danglingLinks(index: string, names: string[]): string[] {
  const present = new Set(names);
  return [...new Set(indexLinkFiles(index).flat())].filter(
    (f) => f !== MEMORY_INDEX_FILE && !present.has(f),
  );
}

/**
 * Memories in `dir` changed since `seenAt()`, asked only once the folder is
 * read, so a look taken meanwhile wins. An unreadable folder counts none (it
 * only feeds a badge).
 */
export async function newMemoryCount(dir: string, seenAt: () => number | null): Promise<number> {
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch (err) {
    if (!isMissing(err))
      caught('projectMemory.count', err, `new memories in ${dir} were not counted`);
    return 0;
  }
  const files = await Promise.all(
    names.filter(isMemoryFileName).map(async (name) => {
      try {
        return { name, mtimeMs: (await fs.promises.stat(path.join(dir, name))).mtimeMs };
      } catch {
        return null; // deleted between readdir and stat
      }
    }),
  );
  return countNewMemories(
    files.filter((f) => f !== null),
    seenAt(),
  );
}

async function readIndexFile(dir: string): Promise<string | null> {
  try {
    return await fs.promises.readFile(path.join(dir, MEMORY_INDEX_FILE), 'utf8');
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/**
 * Remove one memory (`file`, a name in the folder itself, never MEMORY.md)
 * through `remove` (the OS trash), and drop MEMORY.md's lines that point at
 * it alone, so Claude isn't sent to a file that's gone.
 */
export async function deleteMemory(
  project: MemoryProject,
  file: string,
  remove: (fullPath: string) => Promise<void>,
): Promise<void> {
  if (!isMemoryFileName(file)) throw new Error(`Not a memory file: ${file}`);
  const dir = await resolveMemoryDir(project);
  const full = path.join(dir, file);
  await fs.promises.lstat(full);
  await remove(full);
  const index = await readIndexFile(dir);
  if (index === null) return;
  const next = withoutIndexLinks(index, file);
  if (next !== index) await fs.promises.writeFile(path.join(dir, MEMORY_INDEX_FILE), next);
}
