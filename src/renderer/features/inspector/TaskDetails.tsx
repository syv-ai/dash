import { useMemo, type ReactNode } from 'react';
import type { EditorCommitListItem } from '@shared/editor';
import type { GitStatus } from '@shared/git';
import type { PullRequestInfo } from '@shared/pr';
import { withTabChoice } from '@shared/sidebarTabs';
import type { Task } from '@shared/types';
import { linkedItemUrl, upstreamBranchUrl } from '@shared/urls';
import { age } from '@shared/time';
import { useGitStatus, useCommitLinks, useLastCommit } from '@renderer/features/git';
import { useRuntime } from '@renderer/state/runtime';
import {
  selectMainTask,
  selectProjectById,
  selectProjectHasGit,
  selectTaskById,
  selectTokenTotals,
  useProjects,
} from '@renderer/state/projects';
import { useAccounts } from '@renderer/state/accounts';
import { useSettings } from '@renderer/state/settings';
import { ipc, useNow, useResource, type ShownState } from '@renderer/platform';
import { Badge, Skeleton, Tooltip, TextLink } from '@renderer/ui/primitives';
import {
  DetailItem,
  DetailList,
  DetailSection,
  Markdown,
  StackClear,
  StackList,
} from '@renderer/ui/blocks';
import { TruncatedText } from '@renderer/ui/components';
import { unlinkPr, useBranchPrs, useBranchPrsPending } from '@renderer/features/review';
import { trackHiddenTabs, useTaskModelName } from '@renderer/features/tasks';
import { SidebarTabRows } from '@renderer/features/tasks/views';
import { ConnectForgeNote, PrRow } from '@renderer/features/review/views';
import {
  SyncStatus,
  type SyncLinks,
  CommitHash,
  CommitHoverCard,
} from '@renderer/features/git/views';
import { useSectionOpen } from '@renderer/state/ui';
import { taskDetailSections, type DetailRow } from './taskDetailRows';
import { accountContentRef } from './accountSection';
import { TaskAccount } from './TaskAccount';
import { taskLastActive } from './lastActive';
import { useTabLevels } from './tabLevels';

interface TaskDetailsProps {
  task: Task;
  onEditSettings: () => void;
  /** Open a commit in the sidebar's History (selected, its files unfolded). */
  onOpenCommit: (hash: string) => void;
  /** Where the Sync row's ahead / behind counts lead. */
  syncLinks: SyncLinks;
}

/** How often Details' ages ("4 minutes ago", the last commit's "3d") read the time. */
const AGE_TICK_MS = 30_000;

/**
 * When the task's conversation last changed, re-read whenever its session's
 * state moves, with a clock that ticks each half minute so "4 minutes ago" ages.
 */
function useLastActive(
  taskId: string,
  activity: string | null,
): { ms: number | null | undefined; now: number } {
  const read = useResource(taskLastActive, { taskId, activity }, { keepPrevious: true });
  const ms = read.status === 'error' ? null : read.data;
  // A read can land between ticks: never older than what it read.
  const now = Math.max(useNow(AGE_TICK_MS), ms ?? 0);
  return { ms, now };
}

function Rows({ rows }: { rows: DetailRow[] }) {
  return (
    <DetailList>
      {rows.map((r) => (
        <DetailItem
          key={r.label}
          label={r.label}
          title={r.title}
          copy={r.copy}
          mono={r.mono}
          trailing={
            r.caution && (
              <Tooltip content={{ title: 'Risky', body: r.caution }}>
                <Badge tone="warn" size="sm" tabIndex={0}>
                  Risky
                </Badge>
              </Tooltip>
            )
          }
        >
          {r.pending ? <Skeleton className="h-3.5 w-24" /> : r.value}
        </DetailItem>
      ))}
    </DetailList>
  );
}

/** The Details tab: the task in sections that fold, their headings in reach, each there only when it has something to say. */
export function TaskDetails({ task, onEditSettings, onOpenCommit, syncLinks }: TaskDetailsProps) {
  const project = useProjects((s) => selectProjectById(s, task.projectId) ?? null);
  const hasGit = useProjects((s) => selectProjectHasGit(s, task.projectId));
  const mainTask = useProjects((s) => selectMainTask(s, task));
  const createdBy = useProjects((s) =>
    task.createdByTaskId ? selectTaskById(s, task.createdByTaskId) : undefined,
  );
  const tabLevels = useTabLevels(task);
  const setSidebarTab = useProjects((s) => s.setSidebarTab);
  const showCost = useSettings((s) => s.showTaskCost);
  const modelName = useTaskModelName(task);
  const contextUsage = useRuntime((s) => s.contextUsage[task.id]);
  const tokens = useProjects((s) => selectTokenTotals(s, task.id));
  const activity = useRuntime((s) => s.taskActivity[task.id]?.state ?? null);
  const livePermissionMode = useRuntime((s) => s.taskActivity[task.id]?.permissionMode ?? null);
  const hasAccountChoice = useAccounts((s) => s.accounts.length > 1);
  const gitRead = useGitStatus(hasGit ? task.path : null);
  const gitStatus = gitRead.data ?? null;
  const branchPrs = useBranchPrs(task.id);
  const prsPending = useBranchPrsPending(task.id);
  const lastCommitRead = useLastCommit(task.path, hasGit);
  const lastCommit = lastCommitRead.data;
  const { ms: lastActiveMs, now } = useLastActive(task.id, activity);

  const sections = useMemo(
    () =>
      taskDetailSections({
        task,
        tokens,
        projectName: project?.name ?? null,
        hasGit,
        mainTaskName: mainTask?.name ?? null,
        createdByName: createdBy && createdBy.id !== mainTask?.id ? createdBy.name : null,
        liveModel: modelName,
        contextPercent: contextUsage?.percentage ?? null,
        showCost,
        activity,
        livePermissionMode,
        lastActiveMs,
        homeDir: ipc().getHomeDir(),
        now,
      }),
    [
      task,
      tokens,
      project?.name,
      hasGit,
      mainTask,
      createdBy,
      modelName,
      contextUsage,
      showCost,
      activity,
      livePermissionMode,
      lastActiveMs,
      now,
    ],
  );

  const branch = gitStatus?.branch || task.branch;
  const linked = task.linkedItems ?? [];
  const linkedPrs = branchPrs?.linked ?? [];
  const remote = project?.gitRemote ?? null;
  // Its place is kept only for a branch that is pushed: any other has no PR to wait for.
  const awaitsPrs = prsPending && !!gitStatus?.hasUpstream;

  const shown: (DetailsPart | false)[] = [
    { id: 'task', title: 'Task', content: <Rows rows={sections.task} /> },
    hasAccountChoice && {
      id: 'account',
      title: 'Account',
      content: (
        <div ref={accountContentRef} className="grid grid-cols-1 gap-1.5">
          <TaskAccount task={task} />
        </div>
      ),
    },
    { id: 'session', title: 'Session', content: <Rows rows={sections.session} /> },
    sections.usage.length > 0 && {
      id: 'usage',
      title: 'Usage',
      content: <Rows rows={sections.usage} />,
    },
    hasGit && {
      id: 'git',
      title: 'Git',
      content: (
        <DetailList>
          {branch && (
            <DetailItem label="Branch" copy={branch}>
              <BranchLink branch={branch} status={gitStatus} remote={remote} />
            </DetailItem>
          )}
          {gitStatus ? (
            <UpstreamRows status={gitStatus} remote={remote} links={syncLinks} />
          ) : (
            isPending(gitRead) && <PendingUpstreamRows hasRemote={remote !== null} />
          )}
          {isPending(lastCommitRead) && <PendingItem label="Last commit" />}
          {lastCommit && (
            <DetailItem label="Last commit" copy={lastCommit.shortHash}>
              <LastCommit commit={lastCommit} cwd={task.path} onOpen={onOpenCommit} now={now} />
            </DetailItem>
          )}
          {task.useWorktree && (
            <DetailItem label="Branch from">
              {task.branchCreatedByDash ? 'Created by Dash' : 'An existing branch'}
            </DetailItem>
          )}
        </DetailList>
      ),
    },
    {
      id: 'sidebarTabs',
      title: 'Sidebar tabs',
      content: (
        <SidebarTabRows
          value={task.sidebarTabs}
          inherits={tabLevels}
          onPick={(tab, choice) => {
            void setSidebarTab(task, tab, choice);
            const { sidebarTabs } = task;
            trackHiddenTabs('task', sidebarTabs, withTabChoice(sidebarTabs, tab, choice));
          }}
        />
      ),
    },
    (awaitsPrs || !!branchPrs?.unreachable || !!branchPrs?.all.length) && {
      id: 'prs',
      title: 'Pull requests',
      content: (
        <>
          {awaitsPrs && <Skeleton className="h-7" />}
          {branchPrs?.unreachable && (
            <ConnectForgeNote projectId={task.projectId} unreachable={branchPrs.unreachable} />
          )}
          <PrRows prs={branchPrs?.all ?? []} taskId={task.id} />
        </>
      ),
    },
    linkedPrs.length > 0 && {
      id: 'linkedPrs',
      title: 'PRs linked to this task',
      content: <PrRows prs={linkedPrs} taskId={task.id} onUnlink={(pr) => unlinkPr(task.id, pr)} />,
    },
    linked.length > 0 && {
      id: 'linkedItems',
      title: 'Linked items',
      content: (
        <DetailList>
          {linked.map((item) => {
            const url = linkedItemUrl(item, remote);
            return (
              <DetailItem
                key={`${item.provider}-${item.id}`}
                label={<span className="tabular-nums">#{item.id}</span>}
              >
                {url ? (
                  <TextLink href={url} title={item.title}>
                    {item.title}
                  </TextLink>
                ) : (
                  item.title
                )}
              </DetailItem>
            );
          })}
        </DetailList>
      ),
    },
    !!task.contextPrompt?.trim() && {
      id: 'contextPrompt',
      title: 'Context prompt',
      folded: true,
      content: (
        <div className="type-body">
          <Markdown text={task.contextPrompt} />
        </div>
      ),
    },
  ];
  const parts = shown.filter((part) => part !== false);

  return (
    <div className="flex min-h-0 flex-1 flex-col animate-fade-in">
      <StackList count={parts.length}>
        <StackClear above={0}>
          <p className="px-3 pt-3 pb-1 type-caption">
            Edit task settings <TextLink onClick={onEditSettings}>here</TextLink>
          </p>
        </StackClear>
        {parts.map((part, at) => (
          <DetailsSection key={part.id} part={part} stackIndex={at} />
        ))}
      </StackList>
    </div>
  );
}

/** One of Details' sections. */
interface DetailsPart {
  id: string;
  title: string;
  /** Folded until the person opens it. */
  folded?: boolean;
  content: ReactNode;
}

/** A section under a heading that stays in reach and folds; the fold is kept for the session, as every drawer's. */
function DetailsSection({ part, stackIndex }: { part: DetailsPart; stackIndex: number }) {
  const section = useSectionOpen(`details.${part.id}`, !part.folded);
  return (
    <DetailSection title={part.title} collapsible stackIndex={stackIndex} {...section}>
      {part.content}
    </DetailSection>
  );
}

function PrRows({
  prs,
  taskId,
  onUnlink,
}: {
  prs: readonly PullRequestInfo[];
  taskId: string;
  onUnlink?: (pr: PullRequestInfo) => void;
}) {
  if (prs.length === 0) return null;
  return (
    <div className="-mx-1 grid">
      {prs.map((pr) => (
        <PrRow
          key={pr.number}
          pr={pr}
          taskId={taskId}
          onUnlink={onUnlink && (() => onUnlink(pr))}
        />
      ))}
    </div>
  );
}

/** Whether a read is still out: one that failed is not, so nothing waits on it for good. */
const isPending = ({ data, status }: ShownState<unknown>): boolean =>
  data === undefined && status !== 'error';

/** A row whose value is on its way. */
function PendingItem({ label }: { label: string }) {
  return (
    <DetailItem label={label}>
      <Skeleton className="h-3.5 w-32" />
    </DetailItem>
  );
}

/** The rows `UpstreamRows` will most likely show: with no remote a branch tracks nothing, one row. */
function PendingUpstreamRows({ hasRemote }: { hasRemote: boolean }) {
  return (
    <>
      <PendingItem label="Upstream" />
      {hasRemote && <PendingItem label="Sync" />}
    </>
  );
}

/** The branch, linked to its page on the forge once it is pushed (`upstreamBranchUrl`). */
function BranchLink({
  branch,
  status,
  remote,
}: {
  branch: string;
  status: GitStatus | null;
  remote: string | null;
}) {
  const href = upstreamBranchUrl(status, remote);
  if (!href) return <TruncatedText text={branch} />;
  return (
    <TextLink href={href} title={`Open ${branch} on the forge`}>
      {branch}
    </TextLink>
  );
}

/** The branch the checkout tracks, linked to the forge (`upstreamBranchUrl`),
 *  then how far ahead and behind it the checkout is. */
function UpstreamRows({
  status,
  remote,
  links,
}: {
  status: GitStatus;
  remote: string | null;
  links: SyncLinks;
}) {
  const { upstream } = status;
  if (!status.hasUpstream || !upstream) {
    return <DetailItem label="Upstream">No upstream</DetailItem>;
  }
  const name = `${upstream.remote}/${upstream.branch}`;
  const href = upstreamBranchUrl(status, remote);
  return (
    <>
      <DetailItem label="Upstream" copy={name}>
        {href ? (
          <TextLink href={href} title={`Open ${name} on the forge`}>
            {name}
          </TextLink>
        ) : (
          name
        )}
      </DetailItem>
      <DetailItem label="Sync">
        <SyncStatus status={status} links={links} />
      </DetailItem>
    </>
  );
}

/**
 * The branch's newest commit: its subject (opens it in History; hovering
 * shows the shared commit card, body and all), then its hash, linked to the
 * forge once pushed, and its age.
 */
function LastCommit({
  commit,
  cwd,
  onOpen,
  now,
}: {
  commit: EditorCommitListItem;
  cwd: string;
  onOpen: (hash: string) => void;
  /** Details' one clock, which "last active" ages by too. */
  now: number;
}) {
  const links = useCommitLinks(cwd, commit.hash, true);
  // The subject gives way to the hash and age, which always show.
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <CommitHoverCard commit={commit} cwd={cwd} side="left">
        <span className="min-w-0 truncate-control">
          <TextLink truncate onClick={() => onOpen(commit.hash)}>
            {commit.subject || '(no subject)'}
          </TextLink>
        </span>
      </CommitHoverCard>
      <span className="type-caption shrink-0 tabular-nums">
        <CommitHash hash={commit.shortHash} url={links.commitUrl} /> ·{' '}
        {age(commit.authorDate * 1000, now)}
      </span>
    </span>
  );
}
