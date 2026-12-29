import { readLinuxTags } from './linuxTags';
import { portsBySs } from './ports';
import { listByPs, rssBytes } from './ps';
import type { ProcessHost } from './types';

export const linux: ProcessHost = {
  list: () => listByPs({ withSid: true }),
  memoryOf: async (rows) => ({ metric: 'rss', bytesByPid: rssBytes(rows) }),
  tagsOf: readLinuxTags,
  portsOf: portsBySs,
  windowsOf: async () => new Set(),
};
