import { afterEach, describe, expect, it } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { defaultFilesScope, loadFilesScope, parseFilesScope, saveFilesScope } from '../filesScope';

describe('defaultFilesScope', () => {
  it('lists the changes when there are any, else all files', () => {
    expect(defaultFilesScope(3)).toBe('changed');
    expect(defaultFilesScope(0)).toBe('all');
  });

  it('waits for the status to load', () => {
    expect(defaultFilesScope(null)).toBeNull();
  });
});

describe('parseFilesScope', () => {
  it('reads a stored pick', () => {
    expect(parseFilesScope('changed')).toBe('changed');
    expect(parseFilesScope('all')).toBe('all');
  });

  it('reads nothing, or a value it does not know, as no pick', () => {
    expect(parseFilesScope(null)).toBeNull();
    expect(parseFilesScope('changes')).toBeNull();
  });
});

describe('the stored scope', () => {
  afterEach(() => resetWindow());

  it('reads and writes its raw name, per task', () => {
    const storage = installWindow(makeElectronApiMock());
    storage.setItem('dash:files-scope:t1', 'all');
    expect(loadFilesScope('t1')).toBe('all');
    expect(loadFilesScope('t2')).toBeNull();
    saveFilesScope('t2', 'changed');
    expect(storage.getItem('dash:files-scope:t2')).toBe('changed');
  });
});
