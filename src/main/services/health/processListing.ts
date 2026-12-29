import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import { processHost } from './host';
import type { ProcRow } from './host';

/** Every process that runs, to signal by: read once more when the first read fails, and
 *  refused when it isn't whole. */
export async function listProcessesToSignal(): Promise<ProcRow[]> {
  let cause: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await processHost().list();
      // A listing without the process that asked for it isn't whole.
      if (rows.some((r) => r.pid === process.pid)) return rows;
      console.info('[SystemHealth] ps listed no Dash');
    } catch (err) {
      caught('systemHealth.listProcesses', err, 'ps failed');
      cause = err;
    }
  }
  throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE', { cause });
}
