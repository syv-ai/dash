import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import { processHost, UnfinishedProcessList, type ProcRow } from './host';

/** The machine gives no process list (`ProcessHost.list`). */
export class NoProcessList extends IpcError {
  constructor() {
    super('Dash could not list the processes; try again', 'UNAVAILABLE');
  }
}

/** Every process that runs, to signal by: read once more when the first read fails, and
 *  unless that took too long, and refused when it isn't whole. */
export async function listProcessesToSignal(): Promise<ProcRow[]> {
  let cause: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await processHost().list();
      if (rows === null) throw new NoProcessList();
      // A listing without the process that asked for it isn't whole.
      if (rows.some((r) => r.pid === process.pid)) return rows;
      console.info('[SystemHealth] the process list has no Dash');
    } catch (err) {
      if (err instanceof NoProcessList) throw err;
      caught('systemHealth.listProcesses', err, 'no process list');
      cause = err;
      // Each more would keep an archive waiting as long again.
      if (err instanceof UnfinishedProcessList) break;
    }
  }
  throw new IpcError('Dash could not list the processes; try again', 'UNAVAILABLE', { cause });
}
