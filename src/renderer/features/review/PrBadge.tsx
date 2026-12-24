import { useId, useMemo, useState, type ReactNode, type Ref } from 'react';
import { Unlink, Wrench } from 'lucide-react';
import {
  BadgeButton,
  Button,
  Popover,
  PopoverContent,
  PopoverScroll,
  PopoverTrigger,
  Tooltip,
  Badge,
  badgeVariants,
  type RichTooltip,
} from '@renderer/ui/primitives';
import { IconButton, ListRow, RowMarkButton } from '@renderer/ui/components';
import { useRovingList, type RovingRow } from '@renderer/ui/hooks';
import { openLink } from '@renderer/platform';
import { checkLook, ciPulse, ciText, prStatusText, prTone } from './prStatus';
import { PrStateIcon } from './PrStateIcon';
import { cn } from '@renderer/lib';
import { fixCi } from './fixCi';
import { ciLabel } from './labels';
import { badgePr, type BadgePr } from './badgePr';
import { prKey } from './prStore';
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
  return pr.state === 'open' && pr.ci ? `open, ${ciLabel(pr.ci, null)}` : pr.state;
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
      ...(pr.state === 'open' && pr.ci ? [{ label: 'Checks', value: ciLabel(pr.ci, null) }] : []),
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
 *  couldn't be read, in the checks rollup's own look for that. */
function UnreadChecksMark({ pr, size }: { pr: PullRequestInfo; size: number }) {
  if (pr.state !== 'open' || pr.ci !== 'unknown') return null;
  const { icon: Icon, tone } = checkLook('unknown');
  return <Icon size={size} strokeWidth={1.8} className={cn('shrink-0', tone)} aria-hidden />;
}

/** Whether "Fix CI" applies: an open PR whose checks fail, in a task. */
function canFixCi(pr: PullRequestInfo, taskId?: string): taskId is string {
  return !!taskId && pr.state === 'open' && pr.ci === 'failing';
}

/** Fix CI's name and tooltip, the same on its icon button and its label. */
const fixCiLabel = (pr: PullRequestInfo) => `Fix CI for #${pr.number}`;
const fixCiTip = (pr: PullRequestInfo) =>
  `${fixCiLabel(pr)}: type a prompt with its failed checks into this task`;

/** "Fix CI" for a PR with failing checks: types a prompt pointing at them into the task.
 *  Neutral: only an action that deletes or discards is red; the failing state is the label's. */
function FixCiButton({ pr, taskId }: { pr: PullRequestInfo; taskId?: string }) {
  if (!canFixCi(pr, taskId)) return null;
  return (
    <IconButton
      title={fixCiTip(pr)}
      size="sm"
      onClick={(e) => {
        // Beside the pill, in rows that select on a click (a task's PR line).
        e.stopPropagation();
        void fixCi(taskId, pr);
      }}
    >
      <Wrench size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** `FixCiButton` as a label in words, at a PR row's or card's end; `onPress` after it
 *  starts (the list closing). Neutral, as the button is. */
function FixCiLabel({
  pr,
  taskId,
  onPress,
}: {
  pr: PullRequestInfo;
  taskId?: string;
  onPress?: () => void;
}) {
  if (!canFixCi(pr, taskId)) return null;
  return (
    <Tooltip content={fixCiTip(pr)}>
      <BadgeButton
        size="sm"
        aria-label={fixCiLabel(pr)}
        onClick={() => {
          void fixCi(taskId, pr);
          onPress?.();
        }}
      >
        Fix CI
      </BadgeButton>
    </Tooltip>
  );
}

/** A PR's state icon in its state's colour; its row or card writes the state
 *  in words, so the icon is hidden from screen readers. */
function PrMark({ pr }: { pr: PullRequestInfo }) {
  return (
    <span className={badgeVariants({ tone: 'bare', size: 'icon' })}>
      {/* Its colour on the icon itself: a row's leading slot rests in the icon token. */}
      <StateIcon pr={pr} size={11} className={iconColor(pr)} aria-hidden />
    </span>
  );
}

/** A PR's state in words, in its checks' or its state's colour. */
function PrStateLabel({ pr }: { pr: PullRequestInfo }) {
  return <span className={cn('shrink-0 text-xs', stateTextColor(pr))}>{stateText(pr)}</span>;
}

/** One PR in the badge's list, a card as a task's is: its state icon, its number and
 *  title, its state in words under them; the card opens it, and "Fix CI" trails it
 *  while its checks fail. A past PR's card is dimmed. */
function BadgePrCard({
  pr,
  taskId,
  row,
  onOpen,
  onFixCi,
}: {
  pr: PullRequestInfo;
  taskId?: string;
  row: RovingRow;
  onOpen: () => void;
  onFixCi: () => void;
}) {
  return (
    <ListRow
      size="dense"
      pressable
      dimmed={!pr.current}
      labelButton={{ ...row, onClick: onOpen }}
      leading={<PrMark pr={pr} />}
      description={<span className={stateTextColor(pr)}>{stateText(pr)}</span>}
      trailing={<FixCiLabel pr={pr} taskId={taskId} onPress={onFixCi} />}
    >
      <span className="tabular-nums text-ink-3">#{pr.number}</span> {pr.title}
    </ListRow>
  );
}

/** Every PR from the branch, then every one linked to the task, each group newest
 *  first under its label (a group with none isn't drawn), as cards of one list (the
 *  list keys, `docs/keyboard.md`); a card opens its PR, and `onDone` follows a press. */
export function PrCards({
  shown,
  taskId,
  onDone,
}: {
  shown: BadgePr;
  taskId?: string;
  onDone: () => void;
}) {
  const id = useId();
  const groups = useMemo(
    () =>
      [
        { label: 'PRs from this branch', prs: shown.fromBranch },
        { label: 'PRs linked to this task', prs: shown.linked },
      ].filter((g) => g.prs.length > 0),
    [shown.fromBranch, shown.linked],
  );
  const prs = useMemo(() => groups.flatMap((g) => g.prs), [groups]);
  const nodes = useMemo(
    () =>
      prs.map((pr) => ({
        key: prKey(pr.provider, pr.number),
        depth: 0,
        focusable: true,
        // What the card reads, so its number finds it too.
        label: `#${pr.number} ${pr.title}`,
      })),
    [prs],
  );
  const open = (pr: PullRequestInfo) => {
    void openLink(pr.url);
    onDone();
  };
  const roving = useRovingList({ nodes, selectedIndex: -1, onOpen: (i) => open(prs[i]!) });
  return (
    <div ref={roving.listRef} onKeyDown={roving.onKeyDown} className="grid gap-2 p-1.5">
      {groups.map((g, i) => (
        <div key={g.label} role="group" aria-labelledby={`${id}-${i}`} className="grid">
          <h3 id={`${id}-${i}`} className="type-subheading px-2.5 py-1">
            {g.label}
          </h3>
          {g.prs.map((pr) => {
            const key = prKey(pr.provider, pr.number);
            return (
              <BadgePrCard
                key={key}
                pr={pr}
                taskId={taskId}
                row={roving.rowProps(key)}
                onOpen={() => open(pr)}
                onFixCi={onDone}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** The badge's list of PR cards (`PrCards`) in a popover opened by `trigger`, a
 *  `PopoverTrigger`; a press inside closes it. */
function PrListPopover({
  shown,
  taskId,
  trigger,
}: {
  shown: BadgePr;
  taskId?: string;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    // Modal, as the menu it replaced: Tab and Shift+Tab stay in the list, so its
    // focus is never dropped past the page's end as the popover dismisses itself.
    <Popover modal open={open} onOpenChange={setOpen}>
      {trigger}
      <PopoverContent
        align="end"
        // A list as tall as the room beside the badge stops short of the window's edge.
        collisionPadding={8}
        aria-label="Pull requests"
        className="min-w-65 max-w-95"
        // The badge sits in rows that select on a click (a task card).
        onClick={(e) => e.stopPropagation()}
      >
        <PopoverScroll>
          <PrCards shown={shown} taskId={taskId} onDone={() => setOpen(false)} />
        </PopoverScroll>
      </PopoverContent>
    </Popover>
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
          <FixCiLabel pr={pr} taskId={taskId} />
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
 * while they run. Clicking opens a list of cards, every PR from the branch and every one linked to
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
      <PrListPopover
        shown={shown}
        taskId={taskId}
        trigger={
          <PopoverTrigger asChild>
            <RowMarkButton tip={tooltip} label={`PR #${pr.number}`}>
              <span className={cn('flex items-center gap-0.5', tint)}>
                <StateIcon pr={pr} size={11} still={!isCurrent} />
                <UnreadChecksMark pr={pr} size={9} />
              </span>
            </RowMarkButton>
          </PopoverTrigger>
        }
      />
    );
  }
  if (variant === 'button') {
    return (
      <PrListPopover
        shown={shown}
        taskId={taskId}
        trigger={
          <Tooltip content={tooltip}>
            <PopoverTrigger asChild>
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
            </PopoverTrigger>
          </Tooltip>
        }
      />
    );
  }

  if (isCurrent && pr.state === 'closed') return null;
  const iconSize = size === 'sm' ? 10 : 11;
  return (
    <span className="inline-flex items-center gap-0.5">
      <PrListPopover
        shown={shown}
        taskId={taskId}
        trigger={
          <Tooltip content={tooltip}>
            <PopoverTrigger asChild>
              <BadgeButton tone="bare" size={size} onClick={(e) => e.stopPropagation()}>
                {/* `contents`: the badge still lays out the icon and the number. */}
                <span className={cn('contents', tint)}>
                  <StateIcon pr={pr} size={iconSize} still={!isCurrent} />
                  PR #{pr.number}
                  <UnreadChecksMark pr={pr} size={iconSize} />
                </span>
              </BadgeButton>
            </PopoverTrigger>
          </Tooltip>
        }
      />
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
