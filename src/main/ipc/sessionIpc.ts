import { caught } from '@shared/caught';
import { sessionContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { ptyRegistry, supervisorService, taskSessionService } from '@main/services/session';
import type { ClaudeJob } from '@main/services/claude';
import { sessionPtyId } from '@shared/ptyIds';
import type { JobRef } from '@shared/supervisor';
import { knownHome } from './known';
import { adoptSession } from '@main/services/tasks';

const jobNamed = ({ home, jobId }: JobRef): ClaudeJob => ({ home: knownHome(home), id: jobId });

/**
 * Sessions under Claude Code's supervisor that Dash shows but does not own:
 * attach/stop/remove, and "Adopt as task". Task-owned sessions go
 * through the pty:* handlers (their lifecycle follows the task).
 */
export function registerSessionIpc(): void {
  implement(sessionContract, {
    'session:attach': (event, { home, jobId, ...pane }) =>
      taskSessionService.attachForeign({
        ...pane,
        job: jobNamed({ home, jobId }),
        sender: event.sender,
      }),
    'session:stop': async (_event, ref) => {
      const job = jobNamed(ref);
      await ptyRegistry.kill(sessionPtyId(ref));
      await supervisorService.stop(job);
    },
    'session:remove': async (_event, ref) => {
      const job = jobNamed(ref);
      await ptyRegistry.kill(sessionPtyId(ref));
      await supervisorService.stop(job).catch((err: unknown) => caught('sessionIpc.stop', err));
      await supervisorService.remove(job);
    },
    'session:adopt': (_event, { projectId, ...job }) => adoptSession(projectId, job),
  });
}
