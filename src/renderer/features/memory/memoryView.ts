import {
  MEMORY_INDEX_FILE,
  MEMORY_INDEX_MAX_BYTES,
  MEMORY_INDEX_MAX_LINES,
  MEMORY_TYPES,
} from '@shared/memory';
import type { MemoryEntry, MemoryType, ProjectMemory } from '@shared/memory';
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

/** How much of the index Claude loads, in words. */
const MEMORY_INDEX_LIMIT = `${MEMORY_INDEX_MAX_LINES} lines or ${MEMORY_INDEX_MAX_BYTES / 1000}KB`;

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

/** What the Memory pane says when the index has outgrown what a session loads,
 *  or points at memories that are gone. */
export function memoryNotices(memory: ProjectMemory): string[] {
  const notices: string[] = [];
  const cut = memory.entries.filter((e) => e.pastIndexLimit).length;
  if (cut > 0) {
    notices.push(
      `${MEMORY_INDEX_FILE} is over the ${MEMORY_INDEX_LIMIT} Claude loads into a session: Claude doesn't see ${plural(cut, 'memory', 'memories')} past the cut. Shorten the hooks or drop stale lines.`,
    );
  }
  const gone = memory.dangling;
  if (gone.length > 0) {
    notices.push(
      `${MEMORY_INDEX_FILE} points at ${plural(gone.length, 'missing memory', 'missing memories')}: ${gone.join(', ')}.`,
    );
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
 * active task when it is one, else the first. Every task of a repo shares one memory.
 */
export function memoryTaskOf(liveTasks: readonly Task[], activeTaskId: string | null): Task | null {
  return liveTasks.find((t) => t.id === activeTaskId) ?? liveTasks[0] ?? null;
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
