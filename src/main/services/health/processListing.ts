import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import { processHost } from './host';
import type { ProcRow } from './host';

/** The machine gives no process list (`ProcessHost.list`). */
export class NoProcessList extends IpcError {
  constructor() {
    super('Dash could not list the processes; try again', 'UNAVAILABLE');
  }
}

/** Every process that runs, to signal by: read once more when the first read fails, and
 *  refused when it isn't whole. */
export async function listProcessesToSignal(): Promise<ProcRow[]> {
  let cause: unknown;
  let isUnlisted = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await processHost().list();
      isUnlisted = rows === null;
      if (rows === null) continue;
      // A listing without the process that asked for it isn't whole.
      if (rows.some((r) => r.pid === process.pid)) return rows;
      console.info('[SystemHealth] the process list has no Dash');
    } catch (err) {
      caught('systemHealth.listProcesses', err, 'ps failed');
      cause = err;
    }
  }
  if (isUnlisted) throw new NoProcessList();
  throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE', { cause });
}
