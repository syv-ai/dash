import { describe, it, expect } from 'vitest';
import type { MemoryEntry, ProjectMemory } from '@shared/memory';
import type { Task } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';
import {
  listMemories,
  memoryGroups,
  memoryIssueTexts,
  memoryMatches,
  memoryMention,
  memoryNotices,
  memoryScope,
  memorySearchRow,
  memoryTaskOf,
  newMemoriesLabel,
} from '../memoryView';

function entry(p: Partial<MemoryEntry> & { file: string }): MemoryEntry {
  return {
    name: p.file.replace(/\.md$/, ''),
    description: '',
    type: 'other',
    body: '',
    mtimeMs: 0,
    inIndex: true,
    pastIndexLimit: false,
    ...p,
  };
}

describe('listMemories', () => {
  it('flags what Claude will not recall and what has no type, and says so in words', () => {
    const listed = listMemories([
      entry({ file: 'fine.md', type: 'user' }),
      entry({ file: 'loose.md', type: 'user', inIndex: false }),
      entry({ file: 'untyped.md' }),
      entry({ file: 'all.md', inIndex: false }),
    ]);
    expect(Object.fromEntries(listed.map((m) => [m.entry.file, m.issues]))).toEqual({
      'fine.md': [],
      'loose.md': ['unindexed'],
      'untyped.md': ['untyped'],
      'all.md': ['unindexed', 'untyped'],
    });
    expect(memoryIssueTexts(listed[3]!)).toEqual([
      'Not in MEMORY.md, so Claude never recalls it.',
      "No known type, so it isn't filed with the rest.",
    ]);
  });
});

describe('memoryMatches', () => {
  const memory = entry({
    file: 'me.md',
    name: 'Role',
    description: 'Senior engineer',
    body: 'mentions Postgres',
  });

  it('matches name, description and text, ignoring case', () => {
    for (const q of ['role', 'SENIOR', 'postgres', '  '])
      expect(memoryMatches(memory, q)).toBe(true);
    expect(memoryMatches(memory, 'mysql')).toBe(false);
  });
});

describe('memorySearchRow', () => {
  const memory = entry({
    file: 'testing.md',
    name: 'Testing',
    description: 'How the tests run',
    body: 'Run them under Electron. The vitest runner needs the native build.',
  });

  it('marks the name and description where they match, the description kept', () => {
    const row = memorySearchRow(memory, 'test');
    expect(row.name.ranges).toEqual([{ start: 0, end: 4 }]);
    expect(row.description).toEqual({ text: 'How the tests run', ranges: [{ start: 8, end: 12 }] });
  });

  it('shows the text round the match in the description’s place when only the text matched', () => {
    const row = memorySearchRow(memory, 'native');
    expect(row.description?.text).toContain('native build');
    const at = row.description!.ranges[0]!;
    expect(row.description!.text.slice(at.start, at.end)).toBe('native');
  });

  it('keeps the description, unmarked, with no query', () => {
    expect(memorySearchRow(memory, '').description).toEqual({
      text: 'How the tests run',
      ranges: [],
    });
  });
});

describe('memoryNotices', () => {
  const memory: ProjectMemory = {
    dir: '/m',
    exists: true,
    hasIndex: true,
    entries: [entry({ file: 'a.md' })],
    dangling: [],
  };

  it('says nothing while Claude sees everything', () => {
    expect(memoryNotices(memory)).toEqual([]);
  });

  it('counts the memories past the part of the index Claude loads, and flags each', () => {
    const cut = entry({ file: 'b.md', pastIndexLimit: true });
    const [notice] = memoryNotices({ ...memory, entries: [...memory.entries, cut] });
    expect(notice!).toContain('200 lines or 25KB');
    expect(notice!).toContain("Claude doesn't see 1 memory past the cut.");
    expect(listMemories([cut])[0]!.issues).toContain('not-loaded');
  });

  it('names the index lines for memories that are gone', () => {
    expect(memoryNotices({ ...memory, dangling: ['old.md'] })).toEqual([
      'MEMORY.md points at 1 missing memory: old.md.',
    ]);
    const [two] = memoryNotices({ ...memory, dangling: ['a.md', 'b.md'] });
    expect(two!).toContain('2 missing memories: a.md, b.md');
  });
});

describe('newMemoriesLabel', () => {
  it('says how many, in the singular for one', () => {
    expect(newMemoriesLabel(1)).toBe('1 new memory');
    expect(newMemoriesLabel(3)).toBe('3 new memories');
  });
});

describe('memoryTaskOf', () => {
  const task = (id: string, over: Partial<Task> = {}): Task =>
    ({ id, name: `Task ${id}`, projectId: 'p', archivedAt: null, ...over }) as Task;

  it("is the active task when it is one of the project's", () => {
    expect(memoryTaskOf([task('a'), task('b')], 'b')?.id).toBe('b');
  });

  it("is the project's first live task otherwise, and none without one", () => {
    expect(memoryTaskOf([task('a'), task('b')], 'elsewhere')?.id).toBe('a');
    expect(memoryTaskOf([task('a'), task('b')], null)?.id).toBe('a');
    expect(memoryTaskOf([], null)).toBeNull();
  });
});

describe('memoryMention', () => {
  it('@-mentions the path and leaves a space to keep typing', () => {
    expect(memoryMention('/h/.claude/projects/x/memory/a.md')).toBe(
      '@/h/.claude/projects/x/memory/a.md ',
    );
  });

  it('quotes a path with a space in it', () => {
    expect(memoryMention('/Users/Jo Doe/.claude/projects/x/memory/a b.md')).toBe(
      '@"/Users/Jo Doe/.claude/projects/x/memory/a b.md" ',
    );
  });
});

describe('memoryGroups', () => {
  it('groups by type in display order, each by name, without empty groups', () => {
    const groups = memoryGroups([
      entry({ file: 'p.md', type: 'project' }),
      entry({ file: 'b.md', type: 'feedback', name: 'beta' }),
      entry({ file: 'x.md', type: 'other' }),
      entry({ file: 'a.md', type: 'feedback', name: 'Alpha' }),
    ]);
    expect(groups.map((g) => [g.type, g.entries.map((e) => e.name)])).toEqual([
      ['feedback', ['Alpha', 'beta']],
      ['project', ['p']],
      ['other', ['x']],
    ]);
  });
});

describe('memoryScope', () => {
  it("names a project's memory by the project, and the orchestrator's as its own, no project's", () => {
    expect(memoryScope({ id: 'p1', name: 'dash' }).title).toBe('Memory for dash');
    const own = memoryScope({ id: ORCHESTRATOR_PROJECT_ID, name: 'Orchestrator' });
    expect(own.title).toBe("The orchestrator's memory");
    expect(Object.values(own).join(' ')).not.toMatch(/Orchestrator|the project/);
  });
});
