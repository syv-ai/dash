/** What reads the machine's processes, chosen here alone. */
import { darwin } from './darwin';
import { linux } from './linux';
import type { ProcessHost } from './types';
import { win32 } from './win32';

export { UnfinishedProcessList } from './types';
export type { PortsByPid, ProcessHost, ProcessMemory, ProcRow } from './types';

const HOSTS: Partial<Record<NodeJS.Platform, ProcessHost>> = { darwin, win32 };

/** This machine's. */
export const processHost = (): ProcessHost => HOSTS[process.platform] ?? linux;
