import { devMemoryContract } from '@shared/ipc/contracts';
import { devMemoryLog } from '@main/utils/devMemoryLog';
import { implement } from './implement';

export function registerDevMemoryIpc(): void {
  implement(devMemoryContract, {
    'devMemory:report': (_event, report) => devMemoryLog.noteRenderer(report),
    'devMemory:event': (_event, event) => devMemoryLog.event(event.name, event.fields),
  });
}
