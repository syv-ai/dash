import { handle } from './handle';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { z } from 'zod';
import {
  supervisorService,
  startSessionAttach,
  killPtyAwait,
  FOREIGN_SESSION_PTY_PREFIX,
} from '@main/services/session';
import { DatabaseService } from '@main/db';
import { TelemetryService } from '@main/services/telemetry';
import { IpcError } from '@main/utils/errors';
import { withinGitRepo } from '@main/services/git';

const execFileAsync = promisify(execFile);

/**
 * Sessions under Claude Code's supervisor that Dash shows but does not own:
 * listing, attach/stop/remove, and "Adopt as task". Task-owned sessions go
 * through the pty:* handlers (their lifecycle follows the task).
 */
export function registerSessionIpc(): void {
  handle(
    'session:list',
    [z.looseObject({ refresh: z.boolean().optional() }).optional()],
    async (_event, args) => {
      const rows = args?.refresh
        ? await supervisorService.refresh('renderer')
        : supervisorService.getSessions();
      return { success: true, data: rows };
    },
  );

  handle(
    'session:attach',
    [
      z.looseObject({
        jobId: z.string(),
        cwd: z.string(),
        cols: z.number(),
        rows: z.number(),
        isDark: z.boolean().optional(),
      }),
    ],
    async (event, args) => {
      const result = await startSessionAttach({ ...args, sender: event.sender });
      return { success: true, data: result };
    },
  );

  handle('session:stop', [z.string()], async (_event, jobId) => {
    await killPtyAwait(`${FOREIGN_SESSION_PTY_PREFIX}${jobId}`);
    await supervisorService.stop(jobId);
    return { success: true };
  });

  handle('session:remove', [z.string()], async (_event, jobId) => {
    await killPtyAwait(`${FOREIGN_SESSION_PTY_PREFIX}${jobId}`);
    await supervisorService.stop(jobId).catch(() => {});
    await supervisorService.remove(jobId);
    return { success: true };
  });

  // Turn a foreign session into a Dash task at its cwd. The branch is read
  // from the directory; `useWorktree` says whether the cwd is a linked
  // worktree of the project (git-common-dir differs from git-dir).
  handle(
    'session:adopt',
    [z.looseObject({ projectId: z.string(), jobId: z.string() })],
    async (_event, args) => {
      const row = (await supervisorService.refresh('adopt')).find((r) => r.id === args.jobId);
      if (!row) throw new IpcError(`Session ${args.jobId} is no longer listed`, 'NOT_FOUND');
      if (DatabaseService.getTaskByJobId(args.jobId)) {
        throw new IpcError('That session already belongs to a task', 'VALIDATION');
      }
      const git = async (gitArgs: string[]): Promise<string> =>
        (await execFileAsync('git', gitArgs, { cwd: row.cwd })).stdout.trim();
      let branch = '';
      let useWorktree = false;
      // A plain folder: an in-place task with no branch, no git spawned.
      if (withinGitRepo(row.cwd)) {
        try {
          branch = await git(['branch', '--show-current']);
          const [gitDir, commonDir] = await Promise.all([
            git(['rev-parse', '--path-format=absolute', '--git-dir']),
            git(['rev-parse', '--path-format=absolute', '--git-common-dir']),
          ]);
          useWorktree = gitDir !== commonDir;
        } catch {
          // Git failed: in place, with no branch label.
        }
      }
      await killPtyAwait(`${FOREIGN_SESSION_PTY_PREFIX}${args.jobId}`);
      const task = DatabaseService.saveTask({
        projectId: args.projectId,
        name: row.name || `session ${args.jobId}`,
        branch,
        path: row.cwd,
        useWorktree,
        status: 'active',
      });
      DatabaseService.setTaskSession(task.id, {
        jobId: args.jobId,
        sessionId: row.sessionId ?? null,
      });
      TelemetryService.capture('session_adopted');
      return { success: true, data: DatabaseService.getTask(task.id) ?? task };
    },
  );
}
