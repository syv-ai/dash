import { afterEach, describe, it, expect } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { parseStoredView, readStoredView, writeStoredView } from '../viewPersistence';
import type { EditorView } from '../../types';

describe('parseStoredView', () => {
  it('round-trips a working view (HEAD)', () => {
    const v: EditorView = { kind: 'working', ref: 'HEAD' };
    expect(parseStoredView(JSON.stringify(v))).toEqual(v);
  });

  it('round-trips a working view (index)', () => {
    const v: EditorView = { kind: 'working', ref: 'index' };
    expect(parseStoredView(JSON.stringify(v))).toEqual(v);
  });

  it('round-trips a concrete commit view', () => {
    const v: EditorView = { kind: 'commit', hash: 'abc1234' };
    expect(parseStoredView(JSON.stringify(v))).toEqual(v);
  });

  it('reads a stored branch or PR view as none (the working tree): neither is restored', () => {
    expect(parseStoredView(JSON.stringify({ kind: 'branch', base: 'origin/main' }))).toBeNull();
    const pr = { kind: 'pr', provider: 'ado', number: 7, base: 'B', head: 'H' };
    expect(parseStoredView(JSON.stringify(pr))).toBeNull();
  });

  it('rejects the unresolved HEAD commit sentinel', () => {
    expect(parseStoredView(JSON.stringify({ kind: 'commit', hash: 'HEAD' }))).toBeNull();
  });

  it('returns null for null / empty input', () => {
    expect(parseStoredView(null)).toBeNull();
    expect(parseStoredView('')).toBeNull();
  });

  it('returns null for malformed JSON', () => {
    expect(parseStoredView('{not json')).toBeNull();
  });

  it('rejects an unknown kind', () => {
    expect(parseStoredView(JSON.stringify({ kind: 'tag', name: 'v1' }))).toBeNull();
  });

  it('rejects a working view with a bad ref', () => {
    expect(parseStoredView(JSON.stringify({ kind: 'working', ref: 'STAGE' }))).toBeNull();
  });

  it('rejects a commit view with an empty/missing hash', () => {
    expect(parseStoredView(JSON.stringify({ kind: 'commit', hash: '' }))).toBeNull();
    expect(parseStoredView(JSON.stringify({ kind: 'commit' }))).toBeNull();
  });

  it('rejects non-object JSON', () => {
    expect(parseStoredView('42')).toBeNull();
    expect(parseStoredView('"working"')).toBeNull();
    expect(parseStoredView('null')).toBeNull();
  });
});

describe('the stored view', () => {
  afterEach(() => resetWindow());

  it('reads and writes its raw name, per cwd', () => {
    const storage = installWindow(makeElectronApiMock());
    storage.setItem('diffEditor.view:/wt', JSON.stringify({ kind: 'commit', hash: 'abc1234' }));
    expect(readStoredView('/wt')).toEqual({ kind: 'commit', hash: 'abc1234' });
    expect(readStoredView('/other')).toBeNull();
    writeStoredView('/other', { kind: 'working', ref: 'index' });
    expect(JSON.parse(storage.getItem('diffEditor.view:/other')!)).toEqual({
      kind: 'working',
      ref: 'index',
    });
  });
});
