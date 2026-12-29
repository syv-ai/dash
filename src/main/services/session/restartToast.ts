import { toastRenderer } from '@main/utils/toast';

/** A restart that failed: the task it was of, and why. */
export interface RestartFailure {
  taskId: string;
  name: string;
  reason: string;
  /** The prompt it was asked with, where nobody else has it any more. */
  prompt?: string;
}

/** Tell the person, once, of the restarts asked for together that failed. */
export function tellRestartFailures(failures: readonly RestartFailure[]): void {
  const [first, ...others] = failures;
  if (!first) return;
  const lines = failures.map(({ name, reason }) => `${name}: ${reason}`);
  toastRenderer({
    kind: 'error',
    lasting: true,
    ...(others.length === 0
      ? {
          title: `${first.name} didn't restart`,
          description: first.reason,
          ...(first.prompt && { whole: `${first.reason}\n\n${first.prompt}` }),
          key: `restart-refused:${first.taskId}`,
        }
      : {
          title: `${failures.length} tasks didn't restart`,
          description: lines[0],
          whole: lines.join('\n'),
          key: 'restart-refused',
        }),
  });
}
