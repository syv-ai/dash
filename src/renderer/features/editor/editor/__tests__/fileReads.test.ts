import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { createFileReads, type FileKey } from '../useFileLoad';

/*
 * One pane's file reads against a fake bridge: each read its own key, kept
 * only while shown, and a folder reported only for the read still shown.
 */

const view = { kind: 'working', ref: 'HEAD' } as const;
const key = (filePath: string, read = 0): FileKey => ({ cwd: '/w', filePath, view, read });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let answer: (resp: unknown) => void;

beforeEach(() => {
  vi.stubGlobal('window', {
    electronAPI: withChannels({
      'editor:readWorking': () => new Promise((resolve) => (answer = resolve)),
    }),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('file reads', () => {
  it('a read the pane moved on from reports no folder as it lands', async () => {
    const isDirectory = vi.fn();
    const reads = createFileReads(isDirectory);
    const off = reads.subscribe(key('old'), () => {});
    const landOld = answer;
    // The pane switches files: the old read is let go, the new one taken.
    off();
    reads.subscribe(key('new', 1), () => {});
    await settled();
    landOld({ success: false, error: 'is a folder', code: 'IS_DIRECTORY' });
    await settled();
    expect(isDirectory).not.toHaveBeenCalled();
    answer({ success: false, error: 'is a folder', code: 'IS_DIRECTORY' });
    await settled();
    expect(isDirectory).toHaveBeenCalledExactlyOnceWith('new');
  });
});
