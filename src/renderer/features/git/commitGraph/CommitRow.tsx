import type { CSSProperties, RefCallback } from 'react';
import { GitBranch, SquareTerminal, FolderGit2, Tag } from 'lucide-react';
import { CommitAuthor, CommitHash } from '../CommitHoverCard';
import type { GraphCommit, CommitRef } from '@shared/git';
import type { TaskBranchInfo } from './types';
import { getLaneColor } from './graphColors';
import { age } from '@shared/time';
import { Badge, BadgeButton, Button, Tooltip } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';

interface CommitRowProps {
  graphCommit: GraphCommit;
  selected: boolean;
  taskBranches: Map<string, TaskBranchInfo>;
  refColors: Map<string, number>;
  rowIndex?: number;
  /** The repository's GitHub page, for the commit and author links. */
  githubRepoUrl?: string | null;
  /** The list's one Tab stop (roving): the row's subject, then its badges
   *  and links. */
  tabStop: boolean;
  /** The subject button, which the arrow keys focus. */
  rowRef: RefCallback<HTMLElement>;
  /** The subject took focus (a click, Tab, an arrow key): its row becomes the tab stop. */
  onFocusRow: () => void;
  onSelectTask: (taskId: string) => void;
  /** A press on the row (its subject's), or Enter / Space on its subject. */
  onClick: () => void;
  /** The time the list's ages are read against (`useMinuteClock`). */
  now: number;
}

function BadgeIcon({ commitRef, taskInfo }: { commitRef: CommitRef; taskInfo?: TaskBranchInfo }) {
  const size = 9;
  const sw = 2;
  if (taskInfo?.useWorktree)
    return <FolderGit2 size={size} strokeWidth={sw} className="shrink-0" />;
  if (taskInfo) return <SquareTerminal size={size} strokeWidth={sw} className="shrink-0" />;
  if (commitRef.type === 'tag') return <Tag size={size} strokeWidth={sw} className="shrink-0" />;
  return <GitBranch size={size} strokeWidth={sw} className="shrink-0" />;
}

function RefBadge({
  commitRef,
  color,
  taskInfo,
  tabIndex,
  onClickTask,
}: {
  commitRef: CommitRef;
  color?: string;
  taskInfo?: TaskBranchInfo;
  tabIndex?: number;
  onClickTask?: (taskId: string) => void;
}) {
  const label = taskInfo ? taskInfo.name : commitRef.name;

  let title: string;
  if (taskInfo) {
    title = `${taskInfo.useWorktree ? 'Worktree' : 'Task'}: ${taskInfo.name}\nBranch: ${commitRef.name}\nClick to open task`;
  } else if (commitRef.type === 'tag') {
    title = `Tag: ${commitRef.name}`;
  } else if (commitRef.type === 'remote') {
    title = `Remote branch: ${commitRef.name}`;
  } else if (commitRef.type === 'head') {
    title = `Branch: ${commitRef.name} (HEAD)`;
  } else {
    title = `Branch: ${commitRef.name}`;
  }
  // A branch takes its lane's colour (`tint`); a task's badge, and a ref off
  // every lane, stay neutral: a coloured task would read as agent state.
  const tone = color && !taskInfo ? 'tint' : 'neutral';
  const tint = tone === 'tint' ? ({ '--badge-tint': color } as CSSProperties) : undefined;
  const content = (
    <>
      <BadgeIcon commitRef={commitRef} taskInfo={taskInfo} />
      {label}
    </>
  );

  return (
    <Tooltip content={title}>
      {taskInfo && onClickTask ? (
        <BadgeButton
          tone={tone}
          style={tint}
          tabIndex={tabIndex}
          onClick={() => onClickTask(taskInfo.id)}
        >
          {content}
        </BadgeButton>
      ) : (
        <Badge tone={tone} style={tint}>
          {content}
        </Badge>
      )}
    </Tooltip>
  );
}

export function CommitRow({
  graphCommit,
  selected,
  taskBranches,
  refColors,
  rowIndex = 0,
  githubRepoUrl,
  tabStop,
  rowRef,
  onFocusRow,
  onSelectTask,
  onClick,
  now,
}: CommitRowProps) {
  const { commit } = graphCommit;
  // Its badges and links take Tab only from the tab-stop row, so Tab enters
  // the list once and leaves it after that row's own controls.
  const inner = tabStop ? undefined : -1;

  const commitUrl = githubRepoUrl ? `${githubRepoUrl}/commit/${commit.hash}` : null;
  const authorUrl = githubRepoUrl
    ? `${githubRepoUrl}/commits?author=${encodeURIComponent(commit.authorName)}`
    : null;

  return (
    // A list item, not an option: an option's children are presentational,
    // and a row holds a badge you can press and links. The subject is the
    // row's button, stretched: a press anywhere on the row is its.
    <div
      role="listitem"
      className={cn(
        'stretch-host',
        'flex h-(--commit-row) items-center gap-2 px-3 transition-colors',
        selected ? 'bg-select' : 'hover:bg-hover',
        rowIndex < 30 && 'animate-commit-row',
      )}
      // The first rows arrive one after another (`animate-commit-row` reads it).
      style={rowIndex < 30 ? ({ '--row-delay': `${rowIndex * 12}ms` } as CSSProperties) : undefined}
    >
      <div className="flex-1 min-w-0 flex items-center gap-2">
        {/* First in the DOM, so Tab reaches the subject before the badges
            drawn ahead of it (order-first). */}
        <Button
          ref={rowRef}
          variant="bare"
          stretched
          tabIndex={tabStop ? 0 : -1}
          data-key={commit.hash}
          aria-expanded={selected}
          className="min-w-0 flex-1 text-left"
          onFocus={onFocusRow}
          onClick={onClick}
        >
          <span className="block truncate text-sm text-ink">{commit.subject}</span>
        </Button>
        {/* Ref badges — hide remote refs when a matching local branch exists */}
        {commit.refs.length > 0 &&
          (() => {
            const localNames = new Set(
              commit.refs.filter((r) => r.type === 'local' || r.type === 'head').map((r) => r.name),
            );
            const filtered = commit.refs.filter(
              (r) => r.type !== 'remote' || !localNames.has(r.name.replace(/^[^/]+\//, '')),
            );
            return filtered.length > 0 ? (
              <div className="order-first flex shrink-0 items-center gap-1.5">
                {filtered.map((r) => {
                  const colorIdx = refColors.get(r.name);
                  const task = taskBranches.get(r.name);
                  return (
                    <RefBadge
                      key={r.name}
                      commitRef={r}
                      color={colorIdx !== undefined ? getLaneColor(colorIdx) : undefined}
                      taskInfo={task}
                      tabIndex={inner}
                      onClickTask={onSelectTask}
                    />
                  );
                })}
              </div>
            ) : null;
          })()}
      </div>

      {/* Author and hash: links to the forge where it knows them. */}
      <CommitAuthor
        name={commit.authorName}
        url={authorUrl}
        tabIndex={inner}
        className="max-w-30 shrink-0 truncate text-xs text-ink-3"
      />
      <span className="text-xs text-ink-2 shrink-0">
        <CommitHash hash={commit.shortHash} url={commitUrl} tabIndex={inner} />
      </span>

      {/* Relative date */}
      <span className="w-14 shrink-0 text-right text-xs tabular-nums text-ink-3">
        {age(commit.authorDate * 1000, now)}
      </span>
    </div>
  );
}
