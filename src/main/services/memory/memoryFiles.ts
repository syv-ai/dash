import { caught } from '@shared/caught';
import {
  isNewMemory,
  MEMORY_INDEX_FILE,
  MEMORY_INDEX_MAX_CHARS,
  MEMORY_INDEX_MAX_LINES,
  MEMORY_TYPES,
} from '@shared/memory';
import type { MemoryEntry, MemoryFields, MemoryIndexSize, MemoryType } from '@shared/memory';
import type { Frontmatter } from '@main/claudeContract/types';

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const KEY_RE = /^(\s*)([A-Za-z0-9_-]+):\s*(\S.*)?$/;
// A block scalar's header: the value is the deeper-indented lines below it.
const BLOCK_RE = /^[>|][+-]?\d*$/;

function stripQuotes(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

export function toMemoryType(raw: string): MemoryType {
  const t = raw.trim().toLowerCase();
  return (MEMORY_TYPES as readonly string[]).includes(t) ? (t as MemoryType) : 'other';
}

function readScalar(raw: string): string {
  const t = raw.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(t);
      if (typeof parsed === 'string') return parsed;
    } catch (err) {
      // A YAML-only escape: fall through to the plain unquote.
      caught('memoryFiles.scalar', err);
    }
  }
  // YAML's single quotes escape only themselves, by doubling.
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return stripQuotes(t);
}

/**
 * The value of the key on line `at` and how many lines it takes. A block
 * scalar (`>` or `|`) is read as one line, which is all a name or description
 * is here.
 */
function scalarAt(
  lines: string[],
  at: number,
  indent: string,
  raw: string,
): { value: string; span: number } {
  if (!BLOCK_RE.test(raw.trim())) return { value: readScalar(raw), span: 1 };
  let end = at + 1;
  for (; end < lines.length; end++) {
    const line = lines[end] ?? '';
    if (line.trim() && line.length - line.trimStart().length <= indent.length) break;
  }
  const value = lines
    .slice(at + 1, end)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
  return { value, span: end - at };
}

/** A memory file's frontmatter (null when none) and body; the drift check reads the frontmatter whole. */
export function readFrontmatter(content: string): {
  frontmatter: Frontmatter | null;
  body: string;
} {
  const m = FRONTMATTER_RE.exec(content);
  if (!m) return { frontmatter: null, body: content };
  const body = content.slice(m[0].length);
  const frontmatter: Frontmatter = {};
  const lines = (m[1] ?? '').split(/\r?\n/);
  // The top-level key whose indented keys are being read, if any.
  let parent: Record<string, string> | null = null;
  for (let i = 0; i < lines.length; i++) {
    const kv = KEY_RE.exec(lines[i] ?? '');
    if (!kv) continue;
    const [, indent = '', key = '', raw = ''] = kv;
    const { value, span } = scalarAt(lines, i, indent, raw);
    // A block's own lines are text, not keys.
    i += span - 1;
    if (indent) {
      if (parent && !(key in parent)) parent[key] = value;
      continue;
    }
    if (raw.trim() === '') {
      parent = {};
      frontmatter[key] = parent;
    } else {
      parent = null;
      frontmatter[key] = value;
    }
  }
  return { frontmatter, body };
}

/** A top-level text value, or '' (absent, or a nested block). */
function text(fm: Frontmatter, key: string): string {
  const v = fm[key];
  return typeof v === 'string' ? v : '';
}

/**
 * A memory file's frontmatter fields.
 * `type:` sits at the top level (documented) or under `metadata:`; `name` and
 * `description` are taken only at the top level, so a nested key can't shadow them.
 */
export function parseMemoryFile(content: string): MemoryFields {
  const { frontmatter: fm, body } = readFrontmatter(content);
  if (!fm) return { name: '', description: '', type: 'other', body };
  const nested = Object.values(fm).find(
    (v): v is Record<string, string> => typeof v === 'object' && typeof v.type === 'string',
  );
  return {
    name: text(fm, 'name'),
    description: text(fm, 'description'),
    type: toMemoryType(text(fm, 'type') || nested?.type || ''),
    body,
  };
}

/** A memory file's fields, named as it answers to: its frontmatter name, else its basename. */
export function readMemoryFields(content: string, file: string): MemoryFields {
  const parsed = parseMemoryFile(content);
  return { ...parsed, name: parsed.name || file.replace(/\.md$/, '') };
}

/** Whether `name` is a memory's file: a `.md` in the folder itself, and never the index. */
export function isMemoryFileName(name: string): boolean {
  return /^[^/\\:]+\.md$/.test(name) && name.toLowerCase() !== MEMORY_INDEX_FILE.toLowerCase();
}

// `[text](x.md)` or `[text](./x.md)`; a target with spaces sits in angle brackets.
const LINK_RE = /\[[^[\]\n]*\]\((?:<(?:\.\/)?([^/\\:>\n]+\.md)>|(?:\.\/)?([^/\\:)\s]+\.md))\)/g;
const FENCE_RE = /^[ \t]*(?:```|~~~)/;
const INLINE_CODE_RE = /`[^`\n]+`/g;

/**
 * The memory files each line of `index` links to. A link in code (a fenced
 * block or an inline span) is a sample, not an index line.
 */
export function indexLinkFiles(index: string): string[][] {
  let fenced = false;
  return index.split('\n').map((line) => {
    if (FENCE_RE.test(line)) {
      fenced = !fenced;
      return [];
    }
    if (fenced) return [];
    return [...line.replace(INLINE_CODE_RE, '').matchAll(LINK_RE)].map((m) => m[1] ?? m[2] ?? '');
  });
}

const COMMENT_START_RE = /^ {0,3}<!--/;
const COMMENT_RE = /<!--.*?-->/g;
/** A list item's indent, and its marker with the space after it. */
const LIST_ITEM_RE = /^( *)((?:[-*+]|\d{1,9}[.)]) +)/;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * `lines` without their HTML comments, as Claude Code 2.1.358 strips them: a
 * comment that starts a block goes with the blank lines after it, text behind
 * it on its last line stays. One never closed, in a fenced block or indented
 * into a list item is text.
 */
function withoutComments(lines: string[]): string[] {
  const kept: string[] = [];
  const lastClose = lines.map((l) => l.includes('-->')).lastIndexOf(true);
  let fenced = false;
  // Where the text of the list item being read starts: null outside a list.
  let itemText: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const inItem = itemText !== null && indentOf(line) >= itemText;
    if (FENCE_RE.test(line)) fenced = !fenced;
    if (!fenced && !inItem && COMMENT_START_RE.test(line) && i <= lastClose) {
      while (!lines[i]?.includes('-->')) i++;
      const last = lines[i] ?? '';
      const tail = last.slice(last.indexOf('-->') + 3).replace(COMMENT_RE, '');
      if (tail.trim()) kept.push(tail);
      else while (i + 1 < lines.length && !lines[i + 1]?.trim()) i++;
      continue;
    }
    if (!fenced && !inItem && line.trim()) {
      const item = LIST_ITEM_RE.exec(line);
      if (item) itemText = item[0].length;
      // Text after a blank line ends the list; without one it runs on in the item.
      else if (!kept.at(-1)?.trim()) itemText = null;
    }
    kept.push(line);
  }
  return kept;
}

/**
 * The index as Claude Code measures and loads it: without its frontmatter,
 * its comments and the blank lines round it, none of which count towards the
 * limits (code.claude.com/docs/en/errors, "Memory index is over its read limit").
 */
function loadableIndex(index: string): string {
  return withoutComments(readFrontmatter(index).body.split('\n')).join('\n').trim();
}

/** How much of Claude Code's limits `index` takes. */
export function indexSize(index: string): MemoryIndexSize {
  const text = loadableIndex(index);
  return { lines: text ? text.split('\n').length : 0, chars: text.length };
}

/** How many of `lines` Claude Code loads: whole lines, up to its line and character limits. */
function loadedLineCount(lines: string[]): number {
  let chars = 0;
  let count = 0;
  for (const line of lines.slice(0, MEMORY_INDEX_MAX_LINES)) {
    // The last line's break isn't counted.
    chars += line.length + (count > 0 ? 1 : 0);
    if (chars > MEMORY_INDEX_MAX_CHARS) break;
    count++;
  }
  return count;
}

/** What MEMORY.md says of one memory: the index half of a `MemoryEntry`. */
export type MemoryIndexLine = Pick<MemoryEntry, 'inIndex' | 'pastIndexLimit'>;

/**
 * Read `index` once, to ask what it says of each memory: whether a line links
 * it, and whether the first that does is past what Claude loads.
 */
export function readIndex(index: string): (file: string) => MemoryIndexLine {
  const text = loadableIndex(index);
  const links = indexLinkFiles(text);
  const loaded = loadedLineCount(text.split('\n'));
  return (file) => {
    const first = links.findIndex((on) => on.includes(file));
    return { inIndex: first >= 0, pastIndexLimit: first >= loaded };
  };
}

/** Memories changed after `seenAt` (epoch ms): the project row's badge; MEMORY.md doesn't count. */
export function countNewMemories(
  files: { name: string; mtimeMs: number }[],
  seenAt: number | null,
): number {
  return files.filter((f) => isMemoryFileName(f.name) && isNewMemory(f.mtimeMs, seenAt)).length;
}

/** `index` without the lines that point at `file` alone (a line naming others too stays). */
export function withoutIndexLinks(index: string, file: string): string {
  const links = indexLinkFiles(index);
  return index
    .split('\n')
    .filter((_, i) => {
      const on = links[i] ?? [];
      return on.length === 0 || on.some((f) => f !== file);
    })
    .join('\n');
}
