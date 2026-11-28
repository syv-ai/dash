/**
 * What the task dialogs and menus read from main, keyed by what they show it
 * for. Each is read again when a caller mounts (a dialog or menu opens),
 * showing the same key's last value meanwhile, never another key's.
 */
import type { BypassAvailability } from '@shared/types';
import { createResource, ipc, unwrap } from '@renderer/platform';

/** Whether Claude Code's settings let a session in a folder (the key) skip permissions. */
export const bypassAvailability = createResource<string, BypassAvailability>({
  name: 'bypassAvailability',
  key: (cwd) => cwd,
  fetch: async (cwd) => unwrap(await ipc().getBypassAvailability(cwd)),
  staleMs: 0,
});
