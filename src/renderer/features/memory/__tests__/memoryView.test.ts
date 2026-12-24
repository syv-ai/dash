import { describe, it, expect } from 'vitest';
import type { MemoryEntry, ProjectMemory } from '@shared/memory';
import { ago } from '@shared/time';
import type { Task } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';
import {
  listMemories,
  memoryDateTexts,
  memoryGroups,
  memoryIndexFill,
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
    addedAt: null,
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

describe('memoryDateTexts', () => {
  const DAY = 86_400_000;
  const NOW = 10 * DAY;
  const texts = (addedAt: number | null, mtimeMs: number) =>
    memoryDateTexts({ addedAt, mtimeMs }, (ms) => ago(ms, NOW));

  it('says when a memory was added, and edited where that was at another time', () => {
    expect(texts(5 * DAY, 8 * DAY)).toEqual(['Added 5d ago', 'Edited 2d ago']);
    expect(texts(5 * DAY, 5 * DAY)).toEqual(['Added 5d ago']);
    expect(texts(4.5 * DAY, 4.5 * DAY + 60_000)).toEqual(['Added 5d ago']);
  });

  it('says only when it was edited where its added date is not known', () => {
    expect(texts(null, 8 * DAY)).toEqual(['Edited 2d ago']);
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
    index: { lines: 41, chars: 5_500 },
    entries: [entry({ file: 'a.md' })],
    dangling: [],
  };

  it('says nothing while Claude sees everything', () => {
    expect(memoryNotices(memory)).toEqual([]);
  });

  it('cautions as the index nears its limit, where Claude Code itself does: past 80%', () => {
    expect(memoryNotices({ ...memory, index: { lines: 160, chars: 5_000 } })).toEqual([]);
    const [near] = memoryNotices({ ...memory, index: { lines: 161, chars: 5_000 } });
    expect(near).toMatchObject({ tone: 'warn' });
    expect(near!.text).toContain('161 of 200 lines');
  });

  it('past the limit, names the memories Claude does not see, the first few of many', () => {
    const cut = ['b', 'c', 'd', 'e'].map((n) => entry({ file: `${n}.md`, pastIndexLimit: true }));
    const over = { ...memory, index: { lines: 204, chars: 5_000 } };
    const [two] = memoryNotices({ ...over, entries: [...memory.entries, ...cut.slice(0, 2)] });
    expect(two!.tone).toBe('warn');
    expect(two!.text).toContain('over the 200 lines');
    expect(two!.text).toContain("Claude doesn't see 2 memories: b, c.");
    const [many] = memoryNotices({ ...over, entries: cut });
    expect(many!.text).toContain("Claude doesn't see 4 memories: b, c, d and 1 more.");
    expect(listMemories([cut[0]!])[0]!.issues).toContain('not-loaded');
  });

  it('names the index lines for memories that are gone', () => {
    expect(memoryNotices({ ...memory, dangling: ['old.md'] })).toEqual([
      { text: 'MEMORY.md points at 1 missing memory: old.md.' },
    ]);
    const [two] = memoryNotices({ ...memory, dangling: ['a.md', 'b.md'] });
    expect(two!.text).toContain('2 missing memories: a.md, b.md');
  });
});

describe('memoryIndexFill', () => {
  it('goes by the limit the index is nearest to', () => {
    const lines = memoryIndexFill({ lines: 41, chars: 2_500 });
    expect(lines).toMatchObject({ text: '41 of 200 lines', level: 'fits' });
    const chars = memoryIndexFill({ lines: 41, chars: 25_001 });
    expect(chars.level).toBe('over');
    expect(chars.text).toMatch(/characters$/);
    expect(memoryIndexFill({ lines: 200, chars: 25_000 }).level).toBe('near');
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

  const tasks = [task('a'), task('b'), task('c')];

  it("is the active task when it is one of the project's, asleep or not", () => {
    expect(memoryTaskOf(tasks, 'b', ['a'], {})?.id).toBe('b');
  });

  it('is else the awake one whose conversation changed last', () => {
    const lastActive = { a: 300, b: 100, c: 200 };
    expect(memoryTaskOf(tasks, 'elsewhere', ['b', 'c'], lastActive)?.id).toBe('c');
    expect(memoryTaskOf(tasks, null, ['b'], {})?.id).toBe('b');
  });

  it('is none while all sleep', () => {
    expect(memoryTaskOf(tasks, null, [], { a: 300 })).toBeNull();
    expect(memoryTaskOf([], null, ['a'], {})).toBeNull();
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
