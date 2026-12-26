import { useMemo } from 'react';
import type { EditorCommitListItem } from '@shared/editor';
import type { GitStatus } from '@shared/git';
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
import { useSettings } from '@renderer/state/settings';
import { ipc, useNow, useResource } from '@renderer/platform';
import { Badge, Tooltip, TextLink } from '@renderer/ui/primitives';
import { DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
import { Markdown, TruncatedText } from '@renderer/ui/components';
import { unlinkPr, useBranchPrs } from '@renderer/features/review';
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
          {r.value}
        </DetailItem>
      ))}
    </DetailList>
  );
}

/** The Details tab: the task in calm sections, each shown only when it has something to say. */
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
  const gitStatus = useGitStatus(hasGit ? task.path : null).data ?? null;
  const branchPrs = useBranchPrs(task.id);
  const prs = branchPrs?.all;
  const linkedPrs = branchPrs?.linked;
  const lastCommit = useLastCommit(task.path, hasGit);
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
              <DetailItem label="Branch" copy={branch}>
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
                <LastCommit commit={lastCommit} cwd={task.path} onOpen={onOpenCommit} now={now} />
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

      {linkedPrs && linkedPrs.length > 0 && (
        <DetailSection title="PRs linked to this task">
          <div className="-mx-1 grid">
            {linkedPrs.map((pr) => (
              <PrRow
                key={pr.number}
                pr={pr}
                taskId={task.id}
                onUnlink={() => unlinkPr(task.id, pr)}
              />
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
        </DetailSection>
      )}

      <TaskAccount task={task} />

      <DetailSection title="Sidebar tabs">
        <SidebarTabRows
          value={task.sidebarTabs}
          inherits={tabLevels}
          onPick={(tab, choice) => {
            void setSidebarTab(task, tab, choice);
            const { sidebarTabs } = task;
            trackHiddenTabs('task', sidebarTabs, withTabChoice(sidebarTabs, tab, choice));
          }}
        />
      </DetailSection>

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
        <div className="type-body">
          <Markdown text={text} />
        </div>
      </DetailSection>
    </div>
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
