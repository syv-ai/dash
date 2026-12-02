import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { restoreListFolded, useListFold } from '../listFoldStore';

let storage: ReturnType<typeof installWindow>;

beforeEach(() => {
  storage = installWindow(makeElectronApiMock());
  useListFold.setState({ listFolded: false });
});

afterEach(() => resetWindow());

describe('the list column fold', () => {
  it('reads and writes the name an earlier build stored it under', () => {
    storage.setItem('dash:editor-tree-collapsed', '1');
    restoreListFolded();
    expect(useListFold.getState().listFolded).toBe(true);
    useListFold.getState().setListFolded(false);
    expect(storage.getItem('dash:editor-tree-collapsed')).toBe('0');
  });
});
