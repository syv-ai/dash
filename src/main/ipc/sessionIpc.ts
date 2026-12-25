import { caught } from '@shared/caught';
import { sessionContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { ptyRegistry, supervisorService, taskSessionService } from '@main/services/session';
import { sessionPtyId } from '@shared/ptyIds';
import { adoptSession } from '@main/services/tasks';

/**
 * Sessions under Claude Code's supervisor that Dash shows but does not own:
 * attach/stop/remove, and "Adopt as task". Task-owned sessions go
 * through the pty:* handlers (their lifecycle follows the task).
 */
export function registerSessionIpc(): void {
  implement(sessionContract, {
    'session:attach': (event, args) =>
      taskSessionService.attachForeign({ ...args, sender: event.sender }),
    'session:stop': async (_event, jobId) => {
      await ptyRegistry.kill(sessionPtyId(jobId));
      await supervisorService.stop(jobId);
    },
    'session:remove': async (_event, jobId) => {
      await ptyRegistry.kill(sessionPtyId(jobId));
      await supervisorService.stop(jobId).catch((err: unknown) => caught('sessionIpc.stop', err));
      await supervisorService.remove(jobId);
    },
    'session:adopt': (_event, args) => adoptSession(args.projectId, args.jobId),
  });
}
