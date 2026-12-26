import { GitBranch } from 'lucide-react';
import type { Task } from '@shared/types';
import { Notice } from '@renderer/ui/primitives';
import { plural } from '@renderer/lib';
import { useGitStatus } from '@renderer/features/git';

/** Where a task on its main task's branch starts, and what of it stays behind. */
export function MainBranchNote({ task, branch }: { task: Task; branch: string }) {
  const changed = useGitStatus(task.path).data?.files.length ?? 0;
  return (
    <Notice icon={<GitBranch size={14} strokeWidth={1.8} />}>
      Starts from the last commit on {branch}.
      {changed > 0 &&
        ` ${plural(changed, 'uncommitted change')} in ${task.name} ${changed === 1 ? 'stays' : 'stay'} there: commit first to start with ${changed === 1 ? 'it' : 'them'}.`}
    </Notice>
  );
}
