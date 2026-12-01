import { useMemo } from 'react';
import type { EditorCommitListItem, GitStatus, Task } from '@shared/types';
import { forgeBranchUrl, linkedItemUrl, parseForgeRepo } from '@shared/urls';
import { age } from '@shared/time';
import { useGitStatus, useCommitLinks, useLastCommit } from '@renderer/features/git';
import { useRuntime } from '@renderer/state/runtime';
import {
  selectProjectHasGit,
  selectTaskById,
  selectTokenTotals,
  useProjects,
} from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { ipc, useNow, useResource } from '@renderer/platform';
import { Badge, Tooltip, TextLink } from '@renderer/ui/primitives';
import { DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
import { Markdown } from '@renderer/ui/components';
import { useBranchPrs } from '@renderer/features/review';
import { useTaskModelName } from '@renderer/features/tasks';
import { ConnectForgeNote, PrRow } from '@renderer/features/review/views';
import {
  SyncStatus,
  type SyncLinks,
  CommitHash,
  CommitHoverCard,
} from '@renderer/features/git/views';
import { useSectionOpen } from '@renderer/state/ui';
import { taskDetailSections, type DetailRow } from './taskDetailRows';
import { taskLastActive } from './lastActive';

interface TaskDetailsProps {
  task: Task;
  onEditSettings: () => void;
  /** Open a commit in the sidebar's History (selected, its files unfolded). */
  onOpenCommit: (hash: string) => void;
  /** Where the Sync row's ahead / behind counts lead. */
  syncLinks: SyncLinks;
}

/** How often "4 minutes ago" ages. */
const AGE_TICK_MS = 30_000;

/**
 * When the task's conversation last changed, re-read whenever its session's
 * state moves, with a clock that ticks each half minute so "4 minutes ago" ages.
 */
function useLastActive(
  taskId: string,
  activity: string | null,
): { ms: number | null; now: number } {
  const ms = useResource(taskLastActive, { taskId, activity }, { keepPrevious: true }).data ?? null;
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
          title={r.title ?? r.value}
          copy={r.copy}
          mono={r.mono}
          trailing={
            r.caution && (
              <Tooltip
                content={r.caution.split('\n').map((line) => (
                  <div key={line}>{line}</div>
                ))}
              >
                <Badge tone="warn" size="sm" tabIndex={0}>
                  Risky
                </Badge>
              </Tooltip>
            )
          }
        >
          {r.value}
        </DetailItem>
      ))}
    </DetailList>
  );
}

/** The Details tab: the task in calm sections, each shown only when it has something to say. */
export function TaskDetails({ task, onEditSettings, onOpenCommit, syncLinks }: TaskDetailsProps) {
  const project = useProjects((s) => s.projects.find((p) => p.id === task.projectId) ?? null);
  const hasGit = useProjects((s) => selectProjectHasGit(s, task.projectId));
  const parentName = useProjects((s) =>
    task.parentTaskId ? (selectTaskById(s, task.parentTaskId)?.name ?? null) : null,
  );
  const showCost = useSettings((s) => s.showTaskCost);
  const modelName = useTaskModelName(task);
  const contextUsage = useRuntime((s) => s.contextUsage[task.id]);
  const tokens = useProjects((s) => selectTokenTotals(s, task.id));
  const activity = useRuntime((s) => s.taskActivity[task.id]?.state ?? null);
  const livePermissionMode = useRuntime((s) => s.taskActivity[task.id]?.permissionMode ?? null);
  const gitStatus = useGitStatus(hasGit ? task.path : null).data ?? null;
  const branchPrs = useBranchPrs(task.id);
  const prs = branchPrs?.all;
  const lastCommit = useLastCommit(task.path, hasGit);
  const { ms: lastActiveMs, now } = useLastActive(task.id, activity);

  const sections = useMemo(
    () =>
      taskDetailSections({
        task,
        tokens,
        projectName: project?.name ?? null,
        hasGit,
        parentTaskName: parentName,
        liveModel: modelName,
        contextPercent:
          contextUsage && contextUsage.percentage > 0 ? contextUsage.percentage : null,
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
      parentName,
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

  return (
    <div className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto pb-3 animate-fade-in">
      <p className="type-caption px-2.5 pt-3">
        Edit task settings <TextLink onClick={onEditSettings}>here</TextLink>
      </p>

      <DetailSection title="Task">
        <Rows rows={sections.task} />
      </DetailSection>

      <DetailSection title="Session">
        <Rows rows={sections.session} />
      </DetailSection>

      {sections.usage.length > 0 && (
        <DetailSection title="Usage">
          <Rows rows={sections.usage} />
        </DetailSection>
      )}

      {hasGit && (
        <DetailSection title="Git">
          <DetailList>
            {branch && (
              <DetailItem label="Branch" copy={branch} title={branch}>
                <BranchLink
                  branch={branch}
                  status={gitStatus}
                  remote={project?.gitRemote ?? null}
                />
              </DetailItem>
            )}
            {gitStatus && (
              <UpstreamRows
                status={gitStatus}
                remote={project?.gitRemote ?? null}
                links={syncLinks}
              />
            )}
            {lastCommit && (
              <DetailItem label="Last commit" copy={lastCommit.shortHash}>
                <LastCommit commit={lastCommit} cwd={task.path} onOpen={onOpenCommit} />
              </DetailItem>
            )}
            {task.useWorktree && (
              <DetailItem label="Branch from">
                {task.branchCreatedByDash ? 'Created by Dash' : 'An existing branch'}
              </DetailItem>
            )}
          </DetailList>
        </DetailSection>
      )}

      {branchPrs?.unreachable && (
        <DetailSection title="Pull requests">
          <ConnectForgeNote projectId={task.projectId} unreachable={branchPrs.unreachable} />
        </DetailSection>
      )}

      {prs && prs.length > 0 && (
        <DetailSection title="Pull requests">
          <div className="-mx-1 grid">
            {prs.map((pr) => (
              <PrRow key={pr.number} pr={pr} taskId={task.id} />
            ))}
          </div>
        </DetailSection>
      )}

      {linked.length > 0 && (
        <DetailSection title="Linked items">
          <DetailList>
            {linked.map((item) => {
              const url = linkedItemUrl(item, project?.gitRemote ?? null);
              return (
                <DetailItem
                  key={`${item.provider}-${item.id}`}
                  label={<span className="tabular-nums">#{item.id}</span>}
                  title={item.title}
                >
                  {url ? <TextLink href={url}>{item.title}</TextLink> : item.title}
                </DetailItem>
              );
            })}
          </DetailList>
        </DetailSection>
      )}

      {task.contextPrompt?.trim() && <ContextPrompt text={task.contextPrompt} />}
    </div>
  );
}

/** The task's context prompt, a drawer folded until opened (kept for the
 *  session, like every drawer). */
function ContextPrompt({ text }: { text: string }) {
  const section = useSectionOpen('details.contextPrompt', false);
  return (
    <div className="pt-4">
      <DetailSection title="Context prompt" collapsible {...section}>
        <div className="text-sm text-ink-2">
          <Markdown text={text} />
        </div>
      </DetailSection>
    </div>
  );
}

/** The branch, linked to its page on the forge once it is pushed to origin
 *  (the project's remote is origin's). */
function BranchLink({
  branch,
  status,
  remote,
}: {
  branch: string;
  status: GitStatus | null;
  remote: string | null;
}) {
  const upstream = status?.hasUpstream ? status.upstream : null;
  const repo = upstream?.remote === 'origin' ? parseForgeRepo(remote) : null;
  if (!upstream || !repo) return <>{branch}</>;
  return (
    <TextLink href={forgeBranchUrl(repo, upstream.branch)} title={`Open ${branch} on the forge`}>
      {branch}
    </TextLink>
  );
}

/** The branch the checkout tracks, linked to the forge (only an `origin` branch: the
 *  project's remote is origin's), then how far ahead and behind it the checkout is. */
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
  const repo = upstream.remote === 'origin' ? parseForgeRepo(remote) : null;
  return (
    <>
      <DetailItem label="Upstream" title={name} copy={name}>
        {repo ? (
          <TextLink
            href={forgeBranchUrl(repo, upstream.branch)}
            title={`Open ${name} on the forge`}
          >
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
 * forge once pushed, and its age. Links take the `link` colour (PR-review log D191).
 */
function LastCommit({
  commit,
  cwd,
  onOpen,
}: {
  commit: EditorCommitListItem;
  cwd: string;
  onOpen: (hash: string) => void;
}) {
  const links = useCommitLinks(cwd, commit.hash, true);
  // The subject gives way to the hash and age, which always show.
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <CommitHoverCard commit={commit} cwd={cwd} side="left">
        <span className="min-w-0 truncate">
          <TextLink truncate onClick={() => onOpen(commit.hash)}>
            {commit.subject || '(no subject)'}
          </TextLink>
        </span>
      </CommitHoverCard>
      <span className="type-caption shrink-0 tabular-nums">
        <CommitHash hash={commit.shortHash} url={links.commitUrl} /> ·{' '}
        {age(commit.authorDate * 1000, Date.now())}
      </span>
    </span>
  );
}
