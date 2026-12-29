import { ExpectedError } from '@shared/caught';
import { NO_TAGS } from '../taskOwnership';
import type { ProcessHost } from './types';

/** Windows has no `ps`: there only Electron's own processes count, by Electron's figures. */
export const win32: ProcessHost = {
  canList: false,
  list: () => Promise.reject(new ExpectedError('Dash lists no processes on Windows')),
  memoryOf: async () => ({ metric: 'working_set', bytesByPid: new Map() }),
  tagsOf: async () => NO_TAGS,
  portsOf: async () => new Map(),
};
