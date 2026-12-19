import { z } from 'zod';
import { invoke, returns, type DomainContract } from './define';

/** Electron's auto-updater: updates download on their own and install on quit; the renderer observes `autoUpdate:status` and restarts once one is ready. */
export const autoUpdateContract = {
  'autoUpdate:check': invoke([]),
  'autoUpdate:quitAndInstall': invoke([]),
  'autoUpdate:getEnabled': invoke([], returns<boolean>()),
  'autoUpdate:setEnabled': invoke([z.boolean()]),
} satisfies DomainContract<'autoUpdate'>;
