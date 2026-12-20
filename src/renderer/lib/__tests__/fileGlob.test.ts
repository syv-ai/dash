import { describe, expect, it } from 'vitest';
import { includeMatcher, isGlobQuery } from '../fileGlob';
import { searchFiles } from '../fileSearch';

const paths = [
  'src/main/ipc/editorIpc.ts',
  'src/renderer/App.tsx',
  'src/renderer/lib/__tests__/fileGlob.test.ts',
  'docs/api/index.md',
  '.github/workflows/ci.yml',
  'README.md',
];

const found = (query: string) => searchFiles(paths, query).hits.map((h) => h.path);

describe('a glob query', () => {
  it('is one holding * or ?', () => {
    expect(isGlobQuery('*.ts')).toBe(true);
    expect(isGlobQuery('App.ts?')).toBe(true);
    expect(isGlobQuery('src/[id]')).toBe(false);
    expect(isGlobQuery('edsb')).toBe(false);
  });

  it('matches a name at any depth when it has no slash, in path order', () => {
    expect(found('*.ts')).toEqual([
      'src/main/ipc/editorIpc.ts',
      'src/renderer/lib/__tests__/fileGlob.test.ts',
    ]);
  });

  it('matches the whole path when it has one', () => {
    expect(found('src/renderer/**/*.tsx')).toEqual(['src/renderer/App.tsx']);
    expect(found('src/*.tsx')).toEqual([]);
  });

  it('ignores case and reaches dot folders', () => {
    expect(found('*.MD')).toEqual(['README.md', 'docs/api/index.md']);
    expect(found('**/*.yml')).toEqual(['.github/workflows/ci.yml']);
  });

  it('takes braces', () => {
    expect(found('*.{tsx,yml}')).toEqual(['.github/workflows/ci.yml', 'src/renderer/App.tsx']);
  });
});

describe('includeMatcher', () => {
  const kept = (include: string) => {
    const match = includeMatcher(include);
    return match ? paths.filter(match) : null;
  };

  it('is null for an empty list', () => {
    expect(kept('')).toBeNull();
    expect(kept(' , ')).toBeNull();
  });

  it('reads a plain entry as a folder or file at any depth', () => {
    expect(kept('renderer')).toEqual([
      'src/renderer/App.tsx',
      'src/renderer/lib/__tests__/fileGlob.test.ts',
    ]);
    expect(kept('docs/api/')).toEqual(['docs/api/index.md']);
    expect(kept('README.md')).toEqual(['README.md']);
  });

  it('keeps what any comma-separated entry matches', () => {
    expect(kept('*.md, ./src/main')).toEqual([
      'src/main/ipc/editorIpc.ts',
      'docs/api/index.md',
      'README.md',
    ]);
  });
});
