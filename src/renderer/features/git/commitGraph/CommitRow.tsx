import type { CSSProperties } from 'react';
import { GitBranch, SquareTerminal, FolderGit2, Tag } from 'lucide-react';
import { CommitAuthor, CommitHash } from '../CommitHoverCard';
import type { GraphCommit, CommitRef } from '@shared/types';
import type { TaskBranchInfo } from './types';
import { getLaneColor } from './graphColors';
import { ago } from '@shared/time';
import { Badge, BadgeButton, focusRing, Tooltip } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';

interface CommitRowProps {
  graphCommit: GraphCommit;
  selected: boolean;
  taskBranches: Map<string, TaskBranchInfo>;
  refColors: Map<string, number>;
  rowIndex?: number;
  githubSlug?: string | null;
  /** The list's one Tab stop (roving): the row, then its badges and links. */
  tabStop: boolean;
  rowRef: (el: HTMLElement | null) => void;
  /** The row took focus (a click, Tab, an arrow key): it becomes the tab stop. */
  onFocusRow: () => void;
  onSelectTask: (taskId: string) => void;
  /** A click, or Enter / Space on the row itself. */
  onClick: () => void;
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
          onClick={(e) => {
            e.stopPropagation();
            onClickTask(taskInfo.id);
          }}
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
  githubSlug,
  tabStop,
  rowRef,
  onFocusRow,
  onSelectTask,
  onClick,
}: CommitRowProps) {
  const { commit } = graphCommit;
  // Its badges and links take Tab only from the tab-stop row, so Tab enters
  // the list once and leaves it after that row's own controls.
  const inner = tabStop ? undefined : -1;

  const commitUrl = githubSlug ? `https://github.com/${githubSlug}/commit/${commit.hash}` : null;
  const authorUrl = githubSlug
    ? `https://github.com/${githubSlug}/commits?author=${encodeURIComponent(commit.authorName)}`
    : null;

  return (
    <div
      ref={rowRef}
      role="option"
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      data-key={commit.hash}
      className={cn(
        'flex h-(--commit-row) cursor-pointer items-center gap-2 px-3 transition-colors',
        focusRing,
        selected ? 'bg-select' : 'hover:bg-hover',
        rowIndex < 30 && 'animate-commit-row',
      )}
      // The first rows arrive one after another (`animate-commit-row` reads it).
      style={rowIndex < 30 ? ({ '--row-delay': `${rowIndex * 12}ms` } as CSSProperties) : undefined}
      onFocus={(e) => e.target === e.currentTarget && onFocusRow()}
      onClick={onClick}
      onKeyDown={(e) => {
        // A badge or link inside handles its own keys.
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onClick();
      }}
    >
      <div className="flex-1 min-w-0 flex items-center gap-2">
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
              <div className="flex shrink-0 items-center gap-1.5">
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

        {/* Subject */}
        <span className="truncate text-sm text-ink">{commit.subject}</span>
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
        {ago(commit.authorDate * 1000, Date.now())}
      </span>
    </div>
  );
}
