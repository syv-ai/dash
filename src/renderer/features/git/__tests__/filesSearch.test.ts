import { describe, expect, it } from 'vitest';
import type { FileChange } from '@shared/git';
import { filesSearchSource } from '../filesSearch';

const change = (path: string, staged = false): FileChange =>
  ({ path, status: 'modified', staged, additions: 1, deletions: 0 }) as FileChange;

describe('filesSearchSource', () => {
  it('looks through the changes alone while Files lists them', () => {
    const source = filesSearchSource({ changes: [change('src/a.ts')] });
    expect(source.paths).toEqual(['src/a.ts']);
    expect(source.entryOf('src/a.ts')).toMatchObject({
      file: { name: 'a.ts', change: { path: 'src/a.ts' }, ignored: false },
      folder: false,
    });
  });

  it('on "All files", every file, a gitignored folder as one entry and an ignored file quiet', () => {
    const source = filesSearchSource({
      changes: [change('src/a.ts')],
      all: {
        paths: ['README.md', 'src/a.ts'],
        dirs: ['linked'],
        ignored: { files: ['.env'], dirs: ['node_modules'] },
      },
    });
    expect(source.paths.sort()).toEqual([
      '.env',
      'README.md',
      'linked',
      'node_modules',
      'src/a.ts',
    ]);
    expect(source.entryOf('node_modules')).toMatchObject({ folder: true, file: { ignored: true } });
    expect(source.entryOf('linked')).toMatchObject({ folder: true, file: { ignored: false } });
    expect(source.entryOf('.env').file).toMatchObject({ ignored: true, change: null });
    expect(source.entryOf('README.md').file.change).toBeNull();
  });
});
