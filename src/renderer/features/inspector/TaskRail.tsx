import { FileDiff, GitPullRequestArrow, Info, Terminal } from 'lucide-react';
import type { ContextUsage, GitStatus, RateLimits } from '@shared/types';
import { useMinuteClock } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { SyncArrowsStacked, syncSentence } from '@renderer/features/git/views';
import { plural } from '@renderer/features/review';
import { Badge } from '@renderer/ui/primitives';
import { IconButton, Rail, RailItem } from '@renderer/ui/components';
import { LevelReading, levelCells } from '@renderer/features/usage/views';
import { RAIL_SHOW, railParts, type RailShow, type RailTarget } from './rail';
import { getBindingKeys } from '@renderer/lib';

/** The PRs from and into the branch, as the rail counts them, and the
 *  branch's own PR with its unresolved threads (0: no badge). */
interface RailPrs {
  count: number;
  own: { number: number; threads: number } | null;
}

/**
 * The task sidebar collapsed: the usage levels (percent, coloured by use), ahead/behind
 * ("↑3" over "↓1"), the changes and the PRs (badged with the own PR's unresolved threads);
 * Details and the terminal at its foot. A click leads where `RAIL_SHOW` says.
 */
export function TaskRail({
  contextUsage,
  rateLimits,
  status,
  prs,
  onShow,
}: {
  /** The task session's context window use; absent until its first reply. */
  contextUsage?: ContextUsage;
  /** The account's limits; undefined until a session reports one. */
  rateLimits?: RateLimits;
  /** The task's git status; null until loaded. */
  status: GitStatus | null;
  /** The PRs; null in review mode, or with none from or into the branch. */
  prs: RailPrs | null;
  onShow: (show: RailShow) => void;
}) {
  const showSession = useSettings((s) => s.showUsageInline);
  const showLimits = useSettings((s) => s.showRateLimits);
  const toggleBinding = useSettings((s) => s.keybindings.toggleInspector);
  const now = useMinuteClock();
  const levels = levelCells({ contextUsage, rateLimits, showSession, showLimits, now });
  const parts = railParts(status);
  const show = (target: RailTarget) => () => onShow(RAIL_SHOW[target]);

  return (
    <Rail
      label="Show task sidebar"
      tooltip={{
        title: 'Show task sidebar',
        shortcut: toggleBinding && getBindingKeys(toggleBinding),
      }}
      onClick={show('space')}
      footer={
        <>
          <IconButton title="Details" onClick={show('details')}>
            <Info size={14} strokeWidth={1.8} />
          </IconButton>
          <IconButton title="Terminal" onClick={show('terminal')}>
            <Terminal size={14} strokeWidth={1.8} />
          </IconButton>
        </>
      }
    >
      {levels.map((cell) => (
        <RailItem key={cell.key} tooltip={cell.tooltip}>
          <LevelReading cell={cell} />
          <span className="type-caption">{cell.label}</span>
        </RailItem>
      ))}
      {parts.sync && (
        <RailItem
          aria-label={`${syncSentence(parts.sync.ahead, parts.sync.behind)}: show History`}
          tooltip={{
            title: syncSentence(parts.sync.ahead, parts.sync.behind),
            body: 'Click to show History.',
          }}
          onClick={show('sync')}
        >
          <span className="type-body">
            <SyncArrowsStacked {...parts.sync} />
          </span>
        </RailItem>
      )}
      {parts.changes !== null && (
        <RailItem
          aria-label={`${parts.changes} changed: show Files`}
          tooltip={{
            title: `${parts.changes} changed ${parts.changes === 1 ? 'file' : 'files'}`,
            body: 'Click to show Files.',
          }}
          onClick={show('changes')}
        >
          <FileDiff size={14} strokeWidth={1.8} className="text-icon" aria-hidden />
          <span className="type-body tabular-nums">{parts.changes}</span>
        </RailItem>
      )}
      {prs && (
        <RailItem
          aria-label={`${plural(prs.count, 'pull request')}: show PRs`}
          tooltip={{
            icon: GitPullRequestArrow,
            title: `${plural(prs.count, 'pull request')} from or into this branch`,
            rows:
              prs.own && prs.own.threads > 0
                ? [{ label: `Unresolved on #${prs.own.number}`, value: prs.own.threads }]
                : undefined,
            body: 'Click to show PRs.',
          }}
          onClick={show('pr')}
        >
          <GitPullRequestArrow size={14} strokeWidth={1.8} className="text-icon" aria-hidden />
          <span className="type-body flex items-center gap-0.5 tabular-nums">
            {prs.count}
            {prs.own && prs.own.threads > 0 && (
              <Badge size="sm" tone="outline">
                {prs.own.threads}
              </Badge>
            )}
          </span>
        </RailItem>
      )}
    </Rail>
  );
}
