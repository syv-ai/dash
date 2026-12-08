import { useMemo, useState } from 'react';
import type { PullRequest, RelevantPrs } from '@shared/pr';
import type { Task } from '@shared/types';
import { useRovingList } from '@renderer/ui/hooks';
import type { ReviewLanding } from './landing';
import { useProjects } from '@renderer/state/projects';
import { ListedPr } from './ListedPr';
import { taskPrList } from './prList';

const prKey = (pr: Pick<PullRequest, 'provider' | 'number'>) => `${pr.provider}:${pr.number}`;

/**
 * The task sidebar's PRs view: a card per PR (`ListedPr`), the branch's own
 * first, then those into it (`taskPrList`). A list like any other: Space on
 * a PR shows its description in its card (its overview is review mode's,
 * which checks the PR out), Enter reviews it.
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
  const prs = useMemo(() => taskPrList(relevant), [relevant]);
  const nodes = useMemo(
    () => prs.map((pr) => ({ key: prKey(pr), depth: 0, focusable: true, label: pr.title })),
    [prs],
  );
  const [described, setDescribed] = useState<ReadonlySet<string>>(() => new Set());
  const roving = useRovingList({
    nodes,
    selectedIndex: -1,
    onShow: (i) =>
      setDescribed((shown) => {
        const key = nodes[i]!.key;
        const next = new Set(shown);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    onOpen: (i) => onReview(prs[i]!),
  });
  return (
    <div
      ref={roving.listRef}
      role="list"
      aria-label="Pull requests"
      onKeyDown={roving.onKeyDown}
      className="scrollbar-thin-hover flex h-full min-h-0 flex-col gap-2 overflow-y-auto px-1 pt-2 pb-2"
    >
      {prs.map((pr) => (
        <div key={prKey(pr)} role="listitem" className="contents">
          <ListedPr
            pr={pr}
            projectId={task.projectId}
            remote={remote}
            row={roving.rowProps(prKey(pr))}
            described={described.has(prKey(pr))}
            onReview={() => onReview(pr)}
          />
        </div>
      ))}
    </div>
  );
}
