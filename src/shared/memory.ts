/**
 * Claude Code auto-memory categories, in display order: standing rules first,
 * facts that go stale last. `other` catches missing or unknown types.
 */
export const MEMORY_TYPES = ['feedback', 'user', 'reference', 'project', 'other'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

/** The index file Claude keeps beside the memories. */
export const MEMORY_INDEX_FILE = 'MEMORY.md';

/**
 * How much of the index Claude Code loads into a session: its first lines, or
 * its first characters, whichever runs out first. Nothing past that is seen.
 * Its docs call the second limit 25KB, but it counts a string's length: an
 * index of 24,000 two-byte letters loads whole (Claude Code 2.1.358).
 */
export const MEMORY_INDEX_MAX_LINES = 200;
export const MEMORY_INDEX_MAX_CHARS = 25_000;
/** The share of either limit past which Claude Code itself tells Claude to shorten the index. */
export const MEMORY_INDEX_NEAR = 0.8;

/** How much of its two limits an index takes: only what loads counts. */
export interface MemoryIndexSize {
  lines: number;
  chars: number;
}

/** Whether a memory changed since its project's memory was last seen (epoch ms); one never seen has nothing new. */
export function isNewMemory(mtimeMs: number, seenAt: number | null): boolean {
  return seenAt !== null && mtimeMs > seenAt;
}

/** What Dash reads from a memory's file. */
export interface MemoryFields {
  /** Frontmatter `name`. */
  name: string;
  description: string;
  type: MemoryType;
  /** Markdown without the frontmatter block. */
  body: string;
}

/** One `<name>.md` file in a project's auto-memory folder. */
export interface MemoryEntry extends MemoryFields {
  /** Basename, e.g. `feedback_testing.md`: the stable id within a folder. */
  file: string;
  /** Frontmatter `name`, falling back to the basename without `.md`. */
  name: string;
  /** When it was last written. */
  mtimeMs: number;
  /** When it was added, as Dash recorded it (Claude Code's Write and Edit replace
   *  the file, so its birth time is the last write's); null: before Dash looked. */
  addedAt: number | null;
  /** Whether MEMORY.md links to this file. */
  inIndex: boolean;
  /** Linked, but only past the part of MEMORY.md Claude loads: as good as unindexed. */
  pastIndexLimit: boolean;
}

/** A project's auto-memory, as Claude Code stores it. */
export interface ProjectMemory {
  /** Absolute memory folder Dash resolved (shown even when it doesn't exist). */
  dir: string;
  exists: boolean;
  /** MEMORY.md's size; null when the folder has none. */
  index: MemoryIndexSize | null;
  entries: MemoryEntry[];
  /** Memory files MEMORY.md links to that aren't in the folder. */
  dangling: string[];
}
