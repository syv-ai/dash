import { describe, expect, it } from 'vitest';
import { searchFiles } from '@renderer/lib';
import type { FileContentSearch } from '@shared/search';
import {
  describeSearchCount,
  fileSearchRows,
  refineContent,
  type SearchEntry,
} from '../searchRows';

const entryOf = (path: string): SearchEntry => ({
  file: { name: path.slice(path.lastIndexOf('/') + 1), path, change: null, ignored: false },
  folder: false,
});
const match = (line: number) => ({ line, column: 1, preview: 'needle', start: 0, end: 6 });
const content: FileContentSearch = {
  files: [
    { path: 'src/a.ts', matches: [match(3), match(9)] },
    { path: 'b.md', matches: [match(1)] },
  ],
  truncated: false,
};
const names = searchFiles(['src/needle.ts', 'README.md'], 'needle');

describe('fileSearchRows', () => {
  it('lists the name hits under Files, then each file’s lines under In files', () => {
    expect(fileSearchRows(names, entryOf, { search: content }).map((r) => r.key)).toEqual([
      'names:s',
      'names:f:src/needle.ts',
      'text:s',
      'text:f:src/a.ts',
      'text:l:src/a.ts:3',
      'text:l:src/a.ts:9',
      'text:f:b.md',
      'text:l:b.md:1',
    ]);
  });

  it('leaves a closed file’s lines out, its count kept', () => {
    const rows = fileSearchRows(names, entryOf, { search: content }, new Set(['src/a.ts']));
    expect(rows.find((r) => r.key === 'text:f:src/a.ts')).toMatchObject({ lines: 2, open: false });
    expect(rows.some((r) => r.key.startsWith('text:l:src/a.ts'))).toBe(false);
  });

  it('says when matches were cut, and shows a note in place of a content search', () => {
    const cut = fileSearchRows(names, entryOf, { search: { ...content, truncated: true } });
    expect(cut.at(-1)).toMatchObject({ kind: 'note', text: 'More matches not shown' });
    const note = fileSearchRows(names, entryOf, { note: 'Content search covers the working tree' });
    expect(note.map((r) => r.kind)).toEqual(['section', 'file', 'note']);
  });

  it('has no section for what found nothing', () => {
    const none = searchFiles(['README.md'], 'needle');
    expect(fileSearchRows(none, entryOf, { search: { files: [], truncated: false } })).toEqual([]);
  });
});

describe('describeSearchCount', () => {
  it('counts the files by name, and the lines once main has answered', () => {
    expect(describeSearchCount(names)).toBe('1 file');
    expect(describeSearchCount(names, content)).toBe('1 file · 3 lines');
  });
});

describe('refineContent', () => {
  it('keeps of an earlier query’s lines only those holding the typed one, marked again', () => {
    const line = (n: number, preview: string) => ({
      line: n,
      column: 1,
      preview,
      start: 0,
      end: 4,
    });
    const earlier: FileContentSearch = {
      files: [
        { path: 'a.ts', matches: [line(1, 'need it'), line(2, 'needle here')] },
        { path: 'b.ts', matches: [line(1, 'needs')] },
      ],
      truncated: true,
    };
    expect(refineContent(earlier, 'needle')).toEqual({
      files: [
        {
          path: 'a.ts',
          matches: [{ line: 2, column: 1, preview: 'needle here', start: 0, end: 6 }],
        },
      ],
      truncated: true,
    });
  });
});
