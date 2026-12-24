import {
  MEMORY_INDEX_FILE,
  MEMORY_INDEX_MAX_CHARS,
  MEMORY_INDEX_MAX_LINES,
  MEMORY_INDEX_NEAR,
  MEMORY_TYPES,
} from '@shared/memory';
import type { MemoryEntry, MemoryIndexSize, MemoryType, ProjectMemory } from '@shared/memory';
import type { Project, Task } from '@shared/types';
import { isOrchestratorProject } from '@shared/orchestrator';
import { matchRanges, plural, snippetAround, type Snippet } from '@renderer/lib';

export const MEMORY_TYPE_LABELS: Record<MemoryType, string> = {
  user: 'User',
  feedback: 'Feedback',
  project: 'Project',
  reference: 'Reference',
  other: 'Untyped',
};

/** What is off about a memory: Claude won't recall it, or it has no type to be filed under. */
export type MemoryIssue = 'unindexed' | 'not-loaded' | 'untyped';

export const MEMORY_ISSUE_LABELS: Record<MemoryIssue, string> = {
  unindexed: 'not indexed',
  'not-loaded': 'past index limit',
  untyped: 'untyped',
};

/** How full the index is, by the limit it is nearest to. */
export interface MemoryIndexFill {
  /** `41 of 200 lines`, or its characters where they run out first. */
  text: string;
  /** What Claude loads of it, in words: `200 lines`. */
  limit: string;
  /** `near`: Claude Code itself asks Claude to shorten it; `over`: its end isn't loaded. */
  level: 'fits' | 'near' | 'over';
}

export function memoryIndexFill({ lines, chars }: MemoryIndexSize): MemoryIndexFill {
  const byLines = lines / MEMORY_INDEX_MAX_LINES;
  const byChars = chars / MEMORY_INDEX_MAX_CHARS;
  const share = Math.max(byLines, byChars);
  const [used, max, unit] =
    byChars > byLines
      ? [chars, MEMORY_INDEX_MAX_CHARS, 'characters']
      : [lines, MEMORY_INDEX_MAX_LINES, 'lines'];
  const limit = `${max.toLocaleString()} ${unit}`;
  return {
    text: `${used.toLocaleString()} of ${limit}`,
    limit,
    level: share > 1 ? 'over' : share > MEMORY_INDEX_NEAR ? 'near' : 'fits',
  };
}

export interface ListedMemory {
  entry: MemoryEntry;
  issues: MemoryIssue[];
}

/** Whether the memory pane has anything to search: a memory, or a CLAUDE.md file. */
export const memorySearchable = (memory: ProjectMemory, instructions: readonly string[]): boolean =>
  memory.entries.length > 0 || instructions.length > 0;

/** Whether a memory's name, description or text holds `query` (none: every memory does). */
export function memoryMatches(entry: MemoryEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || [entry.name, entry.description, entry.body].some((f) => f.toLowerCase().includes(q));
}

/**
 * A memory's row while searching: its name and description with the matches
 * marked; when only its text matched, a cut of the text round the match in
 * the description's place, so the row says why it is listed.
 */
export function memorySearchRow(
  entry: Pick<MemoryEntry, 'name' | 'description' | 'body'>,
  query: string,
): { name: Snippet; description: Snippet | null } {
  const mark = (text: string): Snippet => ({ text, ranges: matchRanges(text, query) });
  const name = mark(entry.name);
  const description = entry.description ? mark(entry.description) : null;
  const shown = name.ranges.length > 0 || (description?.ranges.length ?? 0) > 0;
  if (!query.trim() || shown || matchRanges(entry.body, query).length === 0) {
    return { name, description };
  }
  return { name, description: snippetAround(entry.body, query) };
}

/**
 * When a memory was added and last edited, a phrase each, `say` putting a time
 * in words. One whose times read the same was not edited since, or not so that
 * it shows: only added. One from before Dash looked has only its edit.
 */
export function memoryDateTexts(
  { addedAt, mtimeMs }: Pick<MemoryEntry, 'addedAt' | 'mtimeMs'>,
  say: (ms: number) => string,
): string[] {
  const edited = `Edited ${say(mtimeMs)}`;
  if (addedAt === null) return [edited];
  const added = `Added ${say(addedAt)}`;
  return mtimeMs <= addedAt || say(mtimeMs) === say(addedAt) ? [added] : [added, edited];
}

/** Each memory with what is off about it. */
export function listMemories(entries: MemoryEntry[]): ListedMemory[] {
  return entries.map((entry) => {
    const issues: MemoryIssue[] = [];
    if (!entry.inIndex) issues.push('unindexed');
    if (entry.pastIndexLimit) issues.push('not-loaded');
    if (entry.type === 'other') issues.push('untyped');
    return { entry, issues };
  });
}

/** What is off about `memory`, a sentence each: its row's tooltip, where the row only flags it. */
export function memoryIssueTexts({ issues }: ListedMemory): string[] {
  const texts: string[] = [];
  if (issues.includes('unindexed')) {
    texts.push(`Not in ${MEMORY_INDEX_FILE}, so Claude never recalls it.`);
  }
  if (issues.includes('not-loaded')) {
    texts.push(`Its line sits past the part of ${MEMORY_INDEX_FILE} Claude loads.`);
  }
  if (issues.includes('untyped')) texts.push("No known type, so it isn't filed with the rest.");
  return texts;
}

/** One thing the Memory pane says above its list. */
export interface MemoryNotice {
  text: string;
  /** `warn`: Claude misses memories, or soon will. */
  tone?: 'warn';
}

/** Memories named in a notice; the rest are counted. */
const NAMED = 3;

/** What the Memory pane says when the index nears or has outgrown what a
 *  session loads, or points at memories that are gone. */
export function memoryNotices(memory: ProjectMemory): MemoryNotice[] {
  const notices: MemoryNotice[] = [];
  const fill = memory.index && memoryIndexFill(memory.index);
  if (fill?.level === 'near') {
    notices.push({
      tone: 'warn',
      text: `${MEMORY_INDEX_FILE} is nearly full: ${fill.text}. Claude won't see what goes past that. Shorten its lines or drop stale ones.`,
    });
  }
  if (fill?.level === 'over') {
    const cut = memory.entries.filter((e) => e.pastIndexLimit).map((e) => e.name);
    const named = cut.slice(0, NAMED).join(', ');
    const more = cut.length > NAMED ? ` and ${cut.length - NAMED} more` : '';
    const missed =
      cut.length > 0
        ? `Claude doesn't see ${plural(cut.length, 'memory', 'memories')}: ${named}${more}.`
        : "Claude doesn't see its end.";
    notices.push({
      tone: 'warn',
      text: `${MEMORY_INDEX_FILE} is over the ${fill.limit} Claude loads into a session. ${missed} Shorten its lines or drop stale ones.`,
    });
  }
  const gone = memory.dangling;
  if (gone.length > 0) {
    notices.push({
      text: `${MEMORY_INDEX_FILE} points at ${plural(gone.length, 'missing memory', 'missing memories')}: ${gone.join(', ')}.`,
    });
  }
  return notices;
}

/** How a memory folder is named where it shows, and what an empty one says. */
export interface MemoryScope {
  title: string;
  tooltip: string;
  emptyHint: string;
}

/**
 * Whose memory the pane shows: a project's, shared by its tasks, or the
 * orchestrator's, which is its folder's alone and about no one project.
 */
export function memoryScope(project: Pick<Project, 'id' | 'name'>): MemoryScope {
  if (isOrchestratorProject(project.id)) {
    return {
      title: "The orchestrator's memory",
      tooltip: "Claude Code's auto memory for the orchestrator's own folder, no project's.",
      emptyHint: 'Claude writes memories here as it learns how you work across your projects.',
    };
  }
  return {
    title: `Memory for ${project.name}`,
    tooltip: `Claude Code's auto memory for ${project.name}, shared by all its tasks.`,
    emptyHint: 'Claude writes memories here as it learns about the project.',
  };
}

/** The project row badge's tooltip. */
export function newMemoriesLabel(count: number): string {
  return plural(count, 'new memory', 'new memories');
}

/**
 * The task whose Agent tab shows a project's memory, of its live tasks: the
 * active task when it is one, else the one of those `awake` whose conversation
 * changed last. None when all sleep, as showing one wakes it. Every task of a
 * repo shares one memory.
 */
export function memoryTaskOf(
  liveTasks: readonly Task[],
  activeTaskId: string | null,
  awake: readonly string[],
  /** When each task's conversation last changed (epoch ms), by id. */
  lastActive: Readonly<Record<string, number | null>>,
): Task | null {
  const active = liveTasks.find((t) => t.id === activeTaskId);
  if (active) return active;
  const at = (t: Task) => lastActive[t.id] ?? 0;
  const [latest] = liveTasks.filter((t) => awake.includes(t.id)).sort((a, b) => at(b) - at(a));
  return latest ?? null;
}

/**
 * What "Mention in prompt" types into the prompt: an @-mention of the file, unsent,
 * ready for more. A path with whitespace goes in quotes (`@"…"`), the form
 * Claude Code reads a spaced path from.
 */
export function memoryMention(path: string): string {
  return /\s/.test(path) ? `@"${path}" ` : `@${path} `;
}

/** One type's memories, as the Memory pane lists them. */
export interface MemoryGroup {
  type: MemoryType;
  entries: MemoryEntry[];
}

/** The memories by type, in `MEMORY_TYPES`' order (standing rules first, untyped last), each by name; no empty groups. */
export function memoryGroups(entries: readonly MemoryEntry[]): MemoryGroup[] {
  return MEMORY_TYPES.map((type) => ({
    type,
    entries: entries
      .filter((e) => e.type === type)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  })).filter((g) => g.entries.length > 0);
}
