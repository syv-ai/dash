import { subtreePids } from '../processTree';
import { readDarwinTags } from './darwinTags';
import { footprintOrRss, readFootprints } from './footprint';
import { portsByLsof } from './ports';
import { listByPs, rssBytes } from './ps';
import type { ProcessHost } from './types';

export const darwin: ProcessHost = {
  list: () => listByPs({ withSid: false }),
  async memoryOf(rows, rootPids) {
    const footprints = await readFootprints(subtreePids(rows, rootPids));
    return footprints
      ? { metric: 'footprint', bytesByPid: footprintOrRss(rows, footprints) }
      : { metric: 'rss', bytesByPid: rssBytes(rows) };
  },
  tagsOf: (pids, userData) => readDarwinTags(pids, userData),
  portsOf: portsByLsof,
  windowsOf: async () => new Set(),
};
