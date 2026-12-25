import { errorText } from '@renderer/lib';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { caught } from '@shared/caught';
import type { PullRequestInfo } from '@shared/pr';
import { ipc, toast } from '@renderer/platform';
import { typeIntoTask } from '@renderer/features/terminal/browser';

/** "Fix CI": main writes the failed checks to a file in the checkout; this types a prompt
 *  pointing at it into the task's session, unsent. */
export async function fixCi(taskId: string, pr: PullRequestInfo): Promise<void> {
  const state = useProjects.getState();
  const { projects } = state;
  const task = selectTaskById(state, taskId);
  const cwd = task?.path || projects.find((p) => p.id === task?.projectId)?.path;
  if (!task || !cwd) return;
  const projectId = task.projectId;

  // One toast: the spinner becomes the failure or the "nothing failed" note,
  // or goes away once there is a prompt to type.
  const failed = `Could not fetch the checks of PR #${pr.number}`;
  const report = await toast
    .progress(
      ipc().invoke('pr:writeCiReport', {
        projectId,
        cwd,
        number: pr.number,
        url: pr.url,
        headSha: pr.headSha,
      }),
      {
        loading: `Fetching the failed checks of PR #${pr.number}…`,
        success: (resp) => {
          if (!resp.success) return { kind: 'error', title: failed, description: resp.error };
          if (!resp.data)
            return {
              kind: 'info',
              title: `No failed checks on PR #${pr.number}`,
              description: 'They may have been re-run.',
            };
          return null;
        },
        error: (err) => ({ kind: 'error', title: failed, description: errorText(err) }),
      },
    )
    .then((resp) => (resp.success ? resp.data : null))
    .catch((err: unknown) => {
      caught('fixCi.report', err);
      return null;
    });
  if (!report) return;

  if (!(await typeIntoTask(taskId, report.prompt))) return;
  toast.success(`Fix CI prompt typed into ${task.name}`, {
    description: report.checksIncomplete
      ? "Some checks couldn't be read, so a failure may be missing. Review it, then press Enter to send."
      : 'Review it, then press Enter to send.',
  });
}
