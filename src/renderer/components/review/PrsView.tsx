import type { PullRequest, RelevantPrs, Task } from '../../../shared/types';
import type { ReviewLanding } from '@renderer/features/inspector/sidebarState';
import { useProjects } from '@renderer/state/projects';
import { ListedPr } from './ListedPr';
import { taskPrList } from './prList';

/**
 * The task sidebar's PRs view (normal mode's, there while the branch has
 * PRs from or into it, `prsTabShown`): each PR a card (`ListedPr`), the
 * branch's own first, then those into it (`taskPrList`). A card enters
 * review mode on its PR.
 */
export function PrsView({
  task,
  relevant,
  onReview,
}: {
  task: Pick<Task, 'id' | 'path' | 'projectId'>;
  relevant: RelevantPrs | null;
  /** Enter review mode on `pr`, on Overview or the view given. */
  onReview: (pr: PullRequest, on?: ReviewLanding) => void;
}) {
  const remote = useProjects(
    (s) => s.projects.find((p) => p.id === task.projectId)?.gitRemote ?? null,
  );
  return (
    <div className="scrollbar-thin-hover flex h-full min-h-0 flex-col gap-2 overflow-y-auto px-1 pt-2 pb-2">
      {taskPrList(relevant).map((pr) => (
        <ListedPr
          key={`${pr.provider}:${pr.number}`}
          pr={pr}
          projectId={task.projectId}
          remote={remote}
          onReview={() => onReview(pr)}
        />
      ))}
    </div>
  );
}
