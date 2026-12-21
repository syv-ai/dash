import { useDeferredValue, useMemo, useRef, useState } from 'react';
import type { PullRequest, RelevantPrs } from '@shared/pr';
import type { Task } from '@shared/types';
import { useRovingList } from '@renderer/ui/hooks';
import type { ReviewLanding } from './landing';
import { useProjects } from '@renderer/state/projects';
import { useListSearch } from '@renderer/state/keyboard';
import { SearchField, SearchToggle, TopRow } from '@renderer/ui/blocks';
import { plural } from '@renderer/lib';
import { useListedPrDetails } from './prHooks';
import { prSearchCount, prSearchMatch } from './prSearch';
import { ListedPr } from './ListedPr';
import { taskPrList } from './prList';

const prKey = (pr: Pick<PullRequest, 'provider' | 'number'>) => `${pr.provider}:${pr.number}`;

/**
 * The task sidebar's PRs view: a card per PR (`ListedPr`), the branch's own
 * first, then those into it, then those linked to the task (`taskPrList`).
 * A list like any other: Space on
 * a PR shows its description in its card (its overview is review mode's,
 * which checks the PR out), Enter reviews it.
 */
export function PrsView({
  task,
  relevant,
  onReview,
  query,
  onQuery,
}: {
  task: Pick<Task, 'id' | 'path' | 'projectId'>;
  relevant: RelevantPrs | null;
  /** Enter review mode on `pr`, on Overview or the view given. */
  onReview: (pr: PullRequest, on?: ReviewLanding) => void;
  /** What the search box holds: while it holds text, the PRs that match. */
  query: string;
  onQuery: (text: string) => void;
}) {
  const remote = useProjects(
    (s) => s.projects.find((p) => p.id === task.projectId)?.gitRemote ?? null,
  );
  const all = useMemo(() => taskPrList(relevant), [relevant]);
  // A search reads each PR's listing, then its text as its details come in.
  const listRef = useRef<HTMLDivElement>(null);
  const keys = useListSearch({ query, onQuery, listRef });
  const typed = useDeferredValue(query);
  const searching = all.length > 0 && typed.trim() !== '';
  const details = useListedPrDetails(task.projectId, all);
  const found = useMemo(
    () =>
      searching
        ? all.flatMap((pr) => {
            const match = prSearchMatch(pr, details.get(pr.number) ?? null, typed);
            return match ? [{ pr, match }] : [];
          })
        : all.map((pr) => ({ pr, match: undefined })),
    [all, details, searching, typed],
  );
  const prs = useMemo(() => found.map((f) => f.pr), [found]);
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
    <div ref={keys.offerRef} className="flex h-full min-h-0 flex-col">
      {all.length > 0 && (
        <TopRow
          start={plural(all.length, 'pull request')}
          tools={<SearchToggle title="Search pull requests" {...keys.toggle} />}
        />
      )}
      {all.length > 0 && (
        <SearchField
          {...keys.field}
          value={query}
          onChange={onQuery}
          placeholder="Search pull requests"
          count={searching ? prSearchCount(prs.length, all.length - details.size) : undefined}
        />
      )}
      <div ref={listRef} className="contents">
        {searching && prs.length === 0 && (
          <p className="type-caption px-3 py-2">No pull requests match</p>
        )}
        <div
          ref={roving.listRef}
          role="list"
          aria-label="Pull requests"
          onKeyDown={roving.onKeyDown}
          className="scrollbar-thin-hover flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pt-2 pb-2"
        >
          {found.map(({ pr, match }) => (
            <div key={prKey(pr)} role="listitem" className="contents">
              <ListedPr
                pr={pr}
                projectId={task.projectId}
                remote={remote}
                row={roving.rowProps(prKey(pr))}
                described={described.has(prKey(pr))}
                onReview={() => onReview(pr)}
                match={match}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
