import { caught, ExpectedError } from '@shared/caught';
import { NO_TAGS } from '../taskOwnership';
import { untold } from '../untold';
import { portsByNetstat } from './ports';
import { isConsoleHost } from '../program';
import { UnfinishedProcessList, type ProcessHost } from './types';
import { ListHelper } from './win32Helper';
import { parseWin32Rows, parseWindowless } from './win32Rows';

const helper = new ListHelper();
const listUntold = untold();

export const win32: ProcessHost = {
  /** Null where there is no PowerShell to be had, as a managed machine may refuse it: only
   *  Electron's own processes count then. */
  async list() {
    try {
      const rows = parseWin32Rows(await helper.ask());
      // A failed query prints nothing but its end.
      if (rows.length === 0) throw new ExpectedError('PowerShell listed no processes');
      return rows;
    } catch (err) {
      if (err instanceof UnfinishedProcessList) throw err;
      if (listUntold(err)) caught('systemHealth.win32List', err, 'no process list');
      return null;
    }
  },
  /** Private bytes: what a process alone holds, paged out or not, as macOS's footprint. The working
   *  set falls as memory runs short, just when the warning matters. */
  memoryOf: async (rows) => ({
    metric: 'private',
    bytesByPid: new Map(rows.map((r) => [r.pid, r.privateBytes ?? 0])),
  }),
  /** Another process's environment can only be read there as a debugger or a password thief would. */
  tagsOf: async () => NO_TAGS,
  portsOf: portsByNetstat,
  /** Windows gives a console's window to the program it was made for, which has the console's host
   *  beside it: a dev server started in a window of its own is no app. */
  async windowsOf(rows, pids) {
    if (pids.size === 0) return pids;
    const without = parseWindowless(await helper.ask(pids));
    const inConsole = new Set(rows.filter((r) => isConsoleHost(r.command)).map((r) => r.ppid));
    return new Set([...pids].filter((pid) => !without.has(pid) && !inConsole.has(pid)));
  },
};
