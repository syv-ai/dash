import { flagNoteText, validateExtraArgs } from '@shared/extraArgs';
import { envKeyProblem, envProblems } from '@shared/taskEnv';
import type { Caller } from '@main/utils/callers';
import { ControlError } from '../registry';

/** From a task caller (Dash's orchestrator included), a risky flag or a
 *  code-running env var is a 403, whether for a task or a project's default
 *  for new tasks: one agent must not loosen another's checks; a person can,
 *  in `settings`. What nobody may set is the task lifecycle's refusal (a 400). */
export function assertLaunchOptions(
  caller: Caller,
  opts: { extraArgs?: string | null; env?: Record<string, string> },
  settings: 'Task settings' | 'Project settings',
): void {
  if (caller.kind !== 'task') return;
  const args = validateExtraArgs(opts.extraArgs);
  const risky = args.ok ? args.risky : [];
  if (risky.length > 0) {
    throw new ControlError(
      403,
      `a task can't give another task ${risky.map((r) => r.flag).join(', ')}: ${risky.map(flagNoteText).join(' ')} A person can set it in ${settings}.`,
    );
  }
  const env = envProblems(opts.env ?? {}, 'task').filter(
    ({ key }) => envKeyProblem(key, 'person') === null,
  );
  if (env.length > 0) {
    throw new ControlError(
      403,
      `a task can't give another task ${env.map((e) => e.key).join(', ')}: ${env.map((e) => e.problem).join(' ')} It would run outside that task's permission checks. A person can set it in ${settings}.`,
    );
  }
}
