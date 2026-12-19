import type { BlameLine } from '@shared/editor';
import { createResource, ipc } from '@renderer/platform';

export interface BlameKey {
  cwd: string;
  filePath: string;
  /** The revision blamed, or null for the working file (uncommitted lines included). */
  ref: string | null;
}

/**
 * A file's per-line authorship. Never fresh (`staleMs: 0`): each time a file
 * comes on screen its blame is read again, the one read before showing until
 * the new one lands. None when git cannot say.
 */
export const blameResource = createResource<BlameKey, BlameLine[]>({
  name: 'editor.blame',
  key: ({ cwd, filePath, ref }) => JSON.stringify([cwd, filePath, ref]),
  staleMs: 0,
  keep: 8,
  fetch: async (key) => {
    const resp = await ipc().invoke('editor:blame', key);
    return resp.success && resp.data ? resp.data.lines : [];
  },
});
