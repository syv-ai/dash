import type { Ref } from 'react';
import { CircleQuestionMark, Unlink, Wrench } from 'lucide-react';
import {
  BadgeButton,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  Badge,
  badgeVariants,
  type RichTooltip,
} from '@renderer/ui/primitives';
import { IconButton, ListRow, RowMarkButton } from '@renderer/ui/components';
import { openLink } from '@renderer/platform';
import { ciPulse, ciText, prStatusText, prTone } from './prStatus';
import { PrStateIcon } from './PrStateIcon';
import { cn } from '@renderer/lib';
import { fixCi } from './fixCi';
import { ciLabel } from './labels';
import { badgePr, type BadgePr } from './badgePr';
import type { PullRequestInfo, PullRequestState } from '@shared/pr';

interface PrBadgeProps {
  /** The PRs standing for the branch now, newest first (see relevantPrs). */
  prs: PullRequestInfo[];
  /** Every PR from the branch, newest first, listed when the badge is clicked;
   *  with no current PR the newest of these shows muted. */
  allPrs?: PullRequestInfo[];
  /** The PRs linked to the task rather than from its branch, newest first,
   *  listed apart; with no current PR from the branch, the newest open one shows. */
  linkedPrs?: PullRequestInfo[];
  size?: 'sm' | 'md';
  /** `pill` (default) shows "PR #n"; `icon` is just the state icon, for dense
   *  mark after a row's name (the sidebar's task rows); `button` is the icon on an icon button's
   *  30px square, for a header row of icon buttons. */
  variant?: 'pill' | 'icon' | 'button';
  /** The task these PRs belong to; enables "Fix CI" on a PR whose checks fail. */
  taskId?: string;
  /** The `button` variant's button, for what hands it the focus (`BranchPrLabel`). */
  ref?: Ref<HTMLButtonElement>;
}

/** A past PR, the branch having no current one: quiet. */
const MUTED = 'text-ink-3';

function stateText(pr: PullRequestInfo): string {
  return pr.state === 'open' && pr.ci ? `open, ${ciLabel(pr.ci)}` : pr.state;
}

/** A PR's tooltip: its number and title, then its state and checks, and
 *  whether it is linked to the task rather than from its branch; with more
 *  than one PR from the branch (or the task), that a click lists them. */
function prTip({ pr, isCurrent, isLinked, fromBranch, linked }: BadgePr): RichTooltip {
  const count = fromBranch.length + linked.length;
  return {
    title: `${isCurrent ? 'PR' : 'Past PR'} #${pr.number}`,
    body: pr.title,
    lines: [
      { label: 'State', value: pr.state },
      ...(pr.state === 'open' && pr.ci ? [{ label: 'Checks', value: ciLabel(pr.ci) }] : []),
      ...(isLinked ? [{ label: 'Linked', value: 'Linked to this task, not from its branch' }] : []),
      ...(count > 1
        ? [
            {
              label: linked.length > 0 ? 'This task' : 'This branch',
              value: `${count} PRs; click to list them`,
            },
          ]
        : []),
    ],
  };
}

/** The icon's colour: an open PR's red while its checks fail, amber while they
 *  run, else its state's (checks that couldn't be read leave it to the words). */
function iconColor(pr: PullRequestInfo): string {
  if (pr.state === 'open' && (pr.ci === 'failing' || pr.ci === 'pending')) return ciText(pr.ci);
  return prStatusText(pr.state);
}

/** The state label's colour: an open PR's checks when it has any, else its state. */
function stateTextColor(pr: PullRequestInfo): string {
  if (pr.state !== 'open' || !pr.ci) return prStatusText(pr.state);
  return ciText(pr.ci);
}

/** The pulse while an open PR's checks run, else nothing. */
function pulse(pr: PullRequestInfo): string {
  return pr.state === 'open' && pr.ci ? ciPulse(pr.ci) : '';
}

/** The PR's state icon; pulses while its checks run unless `still`. It takes
 *  its holder's ink, or `className`'s; `aria-hidden` where the state is
 *  written beside it. */
function StateIcon({
  pr,
  size,
  still,
  className,
  'aria-hidden': hidden,
}: {
  pr: PullRequestInfo;
  size: number;
  still?: boolean;
  className?: string;
  'aria-hidden'?: boolean;
}) {
  return (
    <PrStateIcon
      state={pr.state}
      size={size}
      className={cn('text-inherit', !still && pulse(pr), className)}
      aria-hidden={hidden}
    />
  );
}

/** Where no words say it (a row's mark, the header's button, the pill): an open PR's checks
 *  couldn't be read. A quiet question in ink, as that is no outcome to colour. */
function UnreadChecksMark({ pr, size }: { pr: PullRequestInfo; size: number }) {
  if (pr.state !== 'open' || pr.ci !== 'unknown') return null;
  return (
    <CircleQuestionMark size={size} strokeWidth={1.8} className="shrink-0 text-ink-3" aria-hidden />
  );
}

/** Whether "Fix CI" applies: an open PR whose checks fail, in a task. */
function canFixCi(pr: PullRequestInfo, taskId?: string): taskId is string {
  return !!taskId && pr.state === 'open' && pr.ci === 'failing';
}

/** Fix CI's icon and words, the same on its menu item and its button. */
const FIX_CI_ICON = <Wrench size={14} strokeWidth={1.8} />;
const fixCiLabel = (pr: PullRequestInfo) => `Fix CI for #${pr.number}`;

/** "Fix CI" for a PR with failing checks: types a prompt pointing at them into the task.
 *  Neutral: only an action that deletes or discards is red; the failing state is the label's. */
function FixCiButton({ pr, taskId }: { pr: PullRequestInfo; taskId?: string }) {
  if (!canFixCi(pr, taskId)) return null;
  return (
    <IconButton
      title={`${fixCiLabel(pr)}: type a prompt with its failed checks into this task`}
      size="sm"
      onClick={(e) => {
        // Beside the pill, in rows that select on a click (a task's PR line).
        e.stopPropagation();
        void fixCi(taskId, pr);
      }}
    >
      {FIX_CI_ICON}
    </IconButton>
  );
}

/** A PR's state icon in its state's colour; its row writes the state
 *  beside it (`PrStateLabel`), so the icon is hidden from screen readers. */
function PrMark({ pr }: { pr: PullRequestInfo }) {
  return (
    <span className={badgeVariants({ tone: 'bare', size: 'icon' })}>
      {/* Its colour on the icon itself, so it holds in a menu row too. */}
      <StateIcon pr={pr} size={11} className={iconColor(pr)} aria-hidden />
    </span>
  );
}

/** A PR's state in words, in its checks' or its state's colour. */
function PrStateLabel({ pr }: { pr: PullRequestInfo }) {
  return <span className={cn('shrink-0 text-xs', stateTextColor(pr))}>{stateText(pr)}</span>;
}

/** One PR in the badge's menu, which opens it, and under it "Fix CI" when its checks
 *  fail; a past PR reads quieter. */
function PrMenuItem({ pr, taskId }: { pr: PullRequestInfo; taskId?: string }) {
  return (
    <>
      <DropdownMenuItem onSelect={() => void openLink(pr.url)}>
        <PrMark pr={pr} />
        <span className="shrink-0 tabular-nums text-ink-3">#{pr.number}</span>
        <span className={cn('min-w-0 flex-1 truncate', !pr.current && 'text-ink-2')}>
          {pr.title}
        </span>
        <PrStateLabel pr={pr} />
      </DropdownMenuItem>
      {canFixCi(pr, taskId) && (
        <DropdownMenuItem onSelect={() => void fixCi(taskId, pr)}>
          {FIX_CI_ICON}
          {fixCiLabel(pr)}
        </DropdownMenuItem>
      )}
    </>
  );
}

/** Every PR from the branch, then every one linked to the task, each group
 *  newest first under its label (a group with none isn't drawn); each item
 *  opens the PR. */
function PrList({ shown, taskId }: { shown: BadgePr; taskId?: string }) {
  const groups = [
    { label: 'PRs from this branch', prs: shown.fromBranch },
    { label: 'PRs linked to this task', prs: shown.linked },
  ].filter((g) => g.prs.length > 0);
  return (
    <DropdownMenuContent
      align="end"
      className="min-w-65 max-w-95"
      // The badge sits in rows that select on a click (a task card).
      onClick={(e) => e.stopPropagation()}
    >
      {groups.map((g, i) => (
        <DropdownMenuGroup key={g.label}>
          {i > 0 && <DropdownMenuSeparator />}
          <DropdownMenuLabel>{g.label}</DropdownMenuLabel>
          {g.prs.map((pr) => (
            <PrMenuItem key={pr.number} pr={pr} taskId={taskId} />
          ))}
        </DropdownMenuGroup>
      ))}
    </DropdownMenuContent>
  );
}

/** One PR in the task details' list, a row like its neighbours': its icon, number and
 *  title open it, its state, (when its checks fail) Fix CI and (with `onUnlink`, a PR
 *  linked to the task) Unlink at its end; a past PR's row is dimmed. */
export function PrRow({
  pr,
  taskId,
  onUnlink,
}: {
  pr: PullRequestInfo;
  taskId?: string;
  onUnlink?: () => void;
}) {
  return (
    <ListRow
      size="sm"
      dimmed={!pr.current}
      labelButton={{ onClick: () => void openLink(pr.url) }}
      leading={<PrMark pr={pr} />}
      trailing={
        <>
          <PrStateLabel pr={pr} />
          <FixCiButton pr={pr} taskId={taskId} />
          {onUnlink && (
            <IconButton title={`Unlink #${pr.number} from this task`} size="sm" onClick={onUnlink}>
              <Unlink size={14} strokeWidth={1.8} />
            </IconButton>
          )}
        </>
      }
    >
      <span className="tabular-nums text-ink-3">#{pr.number}</span> {pr.title}
    </ListRow>
  );
}

/**
 * A task's PR (`badgePr`), its icon coloured by state as on GitHub; an open PR's turns red
 * while its checks fail (its open-PR icon keeps it apart from a closed one) and pulses amber
 * while they run. Clicking opens a menu of every PR from the branch and every one linked to
 * the task; with no current PR, the newest past one shows muted. The pill variants hide a
 * closed PR; the icon variant always renders.
 */
export function PrBadge({
  prs,
  allPrs,
  linkedPrs,
  size = 'md',
  variant = 'pill',
  taskId,
  ref,
}: PrBadgeProps) {
  const shown = badgePr(prs, allPrs, linkedPrs);
  if (!shown) return null;
  const { pr, isCurrent } = shown;
  // No fill: the state colour is carried by the icon (and the number) alone,
  // on the content, so a button's own hover never recolours it.
  const tint = isCurrent ? iconColor(pr) : MUTED;
  const tooltip = prTip(shown);

  if (variant === 'icon') {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <RowMarkButton tip={tooltip} label={`PR #${pr.number}`}>
            <span className={cn('flex items-center gap-0.5', tint)}>
              <StateIcon pr={pr} size={11} still={!isCurrent} />
              <UnreadChecksMark pr={pr} size={9} />
            </span>
          </RowMarkButton>
        </DropdownMenuTrigger>
        <PrList shown={shown} taskId={taskId} />
      </DropdownMenu>
    );
  }
  if (variant === 'button') {
    return (
      <DropdownMenu>
        <Tooltip content={tooltip}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={ref}
              variant="ghost"
              size="icon"
              onClick={(e) => e.stopPropagation()}
              aria-label={`PR #${pr.number}`}
            >
              <span className={cn('flex items-center gap-0.5', tint)}>
                <StateIcon pr={pr} size={14} still={!isCurrent} />
                <UnreadChecksMark pr={pr} size={11} />
              </span>
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <PrList shown={shown} taskId={taskId} />
      </DropdownMenu>
    );
  }

  if (isCurrent && pr.state === 'closed') return null;
  const iconSize = size === 'sm' ? 10 : 11;
  return (
    <span className="inline-flex items-center gap-0.5">
      <DropdownMenu>
        <Tooltip content={tooltip}>
          <DropdownMenuTrigger asChild>
            <BadgeButton tone="bare" size={size} onClick={(e) => e.stopPropagation()}>
              {/* `contents`: the badge still lays out the icon and the number. */}
              <span className={cn('contents', tint)}>
                <StateIcon pr={pr} size={iconSize} still={!isCurrent} />
                PR #{pr.number}
                <UnreadChecksMark pr={pr} size={iconSize} />
              </span>
            </BadgeButton>
          </DropdownMenuTrigger>
        </Tooltip>
        <PrList shown={shown} taskId={taskId} />
      </DropdownMenu>
      {isCurrent && <FixCiButton pr={pr} taskId={taskId} />}
    </span>
  );
}

/** A PR's number on its state's tint, not clickable (inside a picker's field). */

export function PrNumberBadge({ number, state }: { number: number; state: PullRequestState }) {
  return (
    <Badge tone={prTone(state)} size="sm">
      PR #{number}
    </Badge>
  );
}
