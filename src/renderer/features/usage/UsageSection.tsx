import { TTR_MEANING, cn } from '@renderer/lib';
import {
  LOOK_BACK_MS,
  type Pace,
  type LimitPaces,
  type LimitKey,
  useRuntime,
} from '@renderer/state/runtime';
import {
  CLOSE_AT_PCT,
  RATE_UNIT,
  formatProjection,
  formatRate,
  formatRateFigure,
  paceOutlook,
  pressingPace,
  type PaceOutlook,
  type PressingPace,
} from './paceView';
import { quietUsageColor, usageColor } from './usageColor';
import { useMinuteClock } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { LEVEL_FIGURE, LevelText, type LevelSize, ProgressRing } from '@renderer/ui/components';
import { Skeleton, Tooltip, type TooltipLine } from '@renderer/ui/primitives';
import { useFittedDensity } from '@renderer/ui/hooks';
import { fitUsage, USAGE_MEASURED, type UsageDensity } from './usageDensity';
import { useLimitsPending } from './useLimitsPending';
import { LIMIT_LABELS, levelCells, type LevelCell, type UsageColumn } from './levels';

/*
 * Fixed-width columns (`auto-cols-usage`), centred as a group with a fixed
 * gap, each a ring (or the pace's figure) over its label and a limit's time
 * to reset: an expanded sidebar leaves them where they are instead of
 * spreading them apart. The row never wraps or overflows: it gives way by its
 * measured width (`fitUsage`), dropping the pace, then the rings and TTRs.
 * Details (the exact reset time) live in tooltips at every density.
 */
/** One column's content: a level (the session's context, a limit), the
 *  pace, or a limit on its way. */
type Cell =
  | LevelCell
  | (UsageColumn &
      ({ kind: 'pace'; rate: string; outlook: PaceOutlook | null } | { kind: 'loading' }));

/** The pace's figure by its outlook, at the level ramp's three stops: green,
 *  it resets first; amber, close; red, the limit comes first; plain ink with
 *  no projection yet. */
const OUTLOOK_TEXT: Record<PaceOutlook, string> = {
  clear: 'text-state-idle',
  close: 'text-warn',
  over: 'text-state-fail',
};

/** One column: the figure on top, its label below, then any caption. Its
 *  tooltip, unless it is a measuring copy (`bare`). */
function Column({ cell, density, bare }: { cell: Cell; density: UsageDensity; bare?: boolean }) {
  const caption = density === 'compact' ? undefined : cell.caption;
  const column = (
    <div className="flex min-w-0 flex-col items-center gap-2">
      <Figure cell={cell} density={density} />
      <span className="flex w-full flex-col items-center">
        <span className="max-w-full truncate type-label">{cell.label}</span>
        {cell.kind === 'loading'
          ? density !== 'compact' && <Skeleton className="h-4 w-14" />
          : caption && (
              <span className="max-w-full truncate type-caption tabular-nums">{caption}</span>
            )}
      </span>
    </div>
  );
  return bare ? column : <Tooltip content={cell.tooltip}>{column}</Tooltip>;
}

/** A level as a ring with its percent inside, or (compact) the percent alone,
 *  coloured by how close it is to full; the pace's rate in a ring-sized box. */
function Figure({ cell, density }: { cell: Cell; density: UsageDensity }) {
  if (cell.kind === 'pace') {
    return (
      <span
        className={cn(
          'flex size-16 items-center justify-center',
          cell.outlook ? OUTLOOK_TEXT[cell.outlook] : 'text-ink',
          LEVEL_FIGURE,
        )}
      >
        {cell.rate}
        <span className="text-ink-2">{RATE_UNIT}</span>
      </span>
    );
  }
  if (cell.kind === 'loading') {
    return density === 'compact' ? (
      <Skeleton className="h-5 w-8" />
    ) : (
      <Skeleton shape="circle" className="size-16" />
    );
  }
  if (density === 'compact') return <LevelReading cell={cell} />;
  const { pct, aria } = cell;
  const reading = pct === null ? '—' : `${pct}%`;
  const color = pct === null ? undefined : usageColor(pct);
  return (
    <ProgressRing value={pct} size={64} stroke={6} color={color} aria-label={aria}>
      <span className={cn(LEVEL_FIGURE, pct === null ? 'text-ink-3' : 'text-ink')}>{reading}</span>
    </ProgressRing>
  );
}

/** A level as its percent alone, coloured by how close it is to full: the
 *  compact row's figure, the collapsed sidebar's rail's, and (`sm`, `quiet`)
 *  a task row's context in the left sidebar, plain ink until it nears full
 *  (`quietUsageColor`). */
export function LevelReading({
  cell: { pct, aria },
  size,
  quiet = false,
}: {
  cell: LevelCell;
  size?: LevelSize;
  quiet?: boolean;
}) {
  const ramp = quiet ? quietUsageColor : usageColor;
  return (
    <LevelText
      value={pct}
      color={pct === null ? undefined : ramp(pct)}
      size={size}
      aria-label={aria}
    >
      {pct === null ? '—' : `${pct}%`}
    </LevelText>
  );
}

/** The cells at `density`: the pace only where there is room for it. */
const shown = (cells: Cell[], density: UsageDensity) =>
  density === 'full' ? cells : cells.filter((c) => c.kind !== 'pace');

/** The limits' columns while they are on their way: ring, label, reset. */
const LOADING_LIMITS: Cell[] = (Object.keys(LIMIT_LABELS) as LimitKey[]).map((limit) => ({
  key: limit,
  kind: 'loading',
  label: LIMIT_LABELS[limit],
  tooltip: {
    title: `${LIMIT_LABELS[limit]} limit`,
    body: "Waiting for Claude Code's first reading.",
  },
}));

/** How far back the barometer looks: "last 30 min", "last hour". */
function lookBack(key: LimitKey): string {
  const minutes = LOOK_BACK_MS[key] / 60_000;
  if (minutes < 60) return `last ${minutes} min`;
  return minutes === 60 ? 'last hour' : `last ${minutes / 60} hours`;
}

/** The span a limit's average pace covers. */
const AVERAGE_LABELS: Record<LimitKey, string> = {
  fiveHour: 'average this window',
  sevenDay: 'average this week',
};

/** A limit's pace as two tooltip lines: the barometer, then the window's
 *  average pace and where it leads. */
function paceLines(limit: LimitKey, pace: Pace | undefined): TooltipLine[] {
  const now =
    pace && pace.perHour !== null
      ? `${formatRate(pace.perHour)} (${lookBack(limit)})`
      : 'not rising, or too few readings yet';
  const average = pace?.projection ? formatProjection(pace.projection) : 'not enough data yet';
  return [
    { label: `${LIMIT_LABELS[limit]} now`, value: now },
    { label: `${LIMIT_LABELS[limit]} ${AVERAGE_LABELS[limit]}`, value: average },
  ];
}

/** The most pressing limit's barometer, "+6%/h" over its look-back, its
 *  figure coloured by where its window's average pace leads (the unit stays
 *  quiet); both limits in the tooltip. */
function paceCell(paces: LimitPaces, pressing: PressingPace): Cell {
  const keys = (Object.keys(LIMIT_LABELS) as LimitKey[]).filter((k) => k in paces);
  const legend =
    "The colour: where the window's average pace so far, idle time included, leads by the reset. " +
    `Green: the limit resets first. Amber: ${CLOSE_AT_PCT}% or more by the reset. Red: the limit comes first.`;
  // A projection names its TTR.
  const ttr = keys.some((k) => paces[k]?.projection);
  return {
    key: 'pace',
    kind: 'pace',
    rate: formatRateFigure(pressing.perHour),
    outlook: pressing.projection ? paceOutlook(pressing.projection) : null,
    label: 'Pace',
    caption: lookBack(pressing.limit),
    tooltip: {
      title: 'Pace',
      body: ttr ? `${legend} ${TTR_MEANING}` : legend,
      lines: keys.flatMap((k) => paceLines(k, paces[k])),
    },
  };
}

/**
 * The top of the task sidebar: the session's context use, the account's
 * 5-hour and weekly limits as rings, and how fast the limits are being used
 * (a setting, off by default, and only once there is a rate to show).
 */
export function UsageSection({ taskId }: { taskId: string }) {
  const contextUsage = useRuntime((s) => s.contextUsage[taskId]);
  const rateLimits = useRuntime((s) => s.shownLimits);
  const paces = useRuntime((s) => s.paces);
  const showSession = useSettings((s) => s.showUsageInline);
  const showLimits = useSettings((s) => s.showRateLimits);
  const showPace = useSettings((s) => s.showPace);
  const now = useMinuteClock();
  const limitsPending = useLimitsPending(rateLimits);

  const pressing = showPace && showLimits && rateLimits ? pressingPace(paces) : null;

  const cells: Cell[] = levelCells({ contextUsage, rateLimits, showSession, showLimits, now });
  if (showLimits && limitsPending) cells.push(...LOADING_LIMITS);
  if (pressing) cells.push(paceCell(paces, pressing));

  const { rootRef, sizerRef, density } = useFittedDensity<UsageDensity>(
    fitUsage,
    'full',
    cells.map((c) => c.key).join(),
  );
  if (cells.length === 0) return null;
  const live = shown(cells, density);

  return (
    <div className="shrink-0 px-1">
      <div
        ref={rootRef}
        className="relative grid grid-flow-col auto-cols-usage items-start justify-center gap-x-2 pt-6 pb-4"
      >
        {live.map((cell) => (
          <Column key={cell.key} cell={cell} density={density} />
        ))}
        {/* The row at each measured density, its columns as wide as its
            widest (as the live grid shares its width out evenly). */}
        <div
          ref={sizerRef}
          aria-hidden
          className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
        >
          {USAGE_MEASURED.map((d) => (
            <div key={d} className="grid w-max auto-cols-fr grid-flow-col gap-x-2">
              {shown(cells, d).map((cell) => (
                <Column key={cell.key} cell={cell} density={d} bare />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
