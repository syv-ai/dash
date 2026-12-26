import { accountName } from '@shared/accounts';
import {
  LIMIT_KEYS,
  resetClock,
  type AccountReading,
  type RateLimitInfo,
  type UsageLimitHit,
} from '@shared/rateLimits';
import { ago } from '@shared/time';
import { cn, formatResetTime } from '@renderer/lib';
import { useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { LevelText, TruncatedText } from '@renderer/ui/components';
import { Badge, Meter } from '@renderer/ui/primitives';
import { LIMIT_LABELS } from './levels';
import { useTaskAccount } from './taskLimits';
import { quietUsageColor } from './usageColor';

/** Where the dialog is too narrow for the columns, a row takes two lines: the name and the age, then the figures. */
const ROW = '@max-md/limits:grid @max-md/limits:grid-cols-2 @max-md/limits:gap-x-4';
const FIGURES = '@max-md/limits:order-last @max-md/limits:pr-0';

/**
 * Every account's limits, a row each and a column per limit, so that the one
 * with room is found down a column. The 5-hour column only where some account
 * has that limit.
 */
export function AccountLimitsTable({ now }: { now: number }) {
  const accounts = useAccounts((s) => s.accounts);
  const usage = useRuntime((s) => s.limitUsage);
  const readings = useRuntime((s) => s.limitReadings);
  const hits = useRuntime((s) => s.limitHits);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  const taskAccount = useTaskAccount(activeTaskId);
  const limits = LIMIT_KEYS.filter(
    (key) => key === 'sevenDay' || accounts.some((a) => usage[a.id]?.shown?.[key] !== undefined),
  );
  return (
    <div className="@container/limits">
      <table className="w-full table-fixed @max-md/limits:block">
        <thead className="@max-md/limits:block">
          <tr className={cn('text-left', ROW)}>
            <th scope="col" className="w-1/4 pr-4 pb-1.5 type-label @max-md/limits:w-auto">
              Account
            </th>
            {limits.map((key) => (
              <th key={key} scope="col" className={cn('pr-6 pb-1.5 type-label', FIGURES)}>
                {LIMIT_LABELS[key]}
              </th>
            ))}
            <th scope="col" className="w-1/6 pb-1.5 text-right type-label @max-md/limits:w-auto">
              Read
            </th>
          </tr>
        </thead>
        <tbody className="@max-md/limits:block">
          {accounts.map((account) => {
            const { id } = account;
            const name = accountName(account);
            const shown = usage[id]?.shown;
            return (
              <tr key={id} className={cn('border-t border-line align-top', ROW)}>
                <th scope="row" className="min-w-0 py-2 pr-4 text-left type-body">
                  <TruncatedText text={name} />
                  {activeTaskId !== null && id === taskAccount && (
                    <Badge size="sm">Current task</Badge>
                  )}
                </th>
                {shown ? (
                  limits.map((key) => (
                    <td key={key} className={cn('py-2 pr-6', FIGURES)}>
                      <LimitFigure
                        info={shown[key]}
                        name={`${name}: ${LIMIT_LABELS[key]} limit used`}
                        now={now}
                      />
                    </td>
                  ))
                ) : (
                  <td
                    colSpan={limits.length}
                    className={cn('py-2 pr-6 type-caption @max-md/limits:col-span-full', FIGURES)}
                  >
                    No figures yet. They show after its first reply.
                  </td>
                )}
                <td className="py-2 text-right type-caption tabular-nums">
                  {shown ? heardText(readings[id], hits[id], now) : 'never'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One limit of one account: its share, and when it resets. */
function LimitFigure({
  info,
  name,
  now,
}: {
  /** Null with no window running; undefined for a limit the account never reported. */
  info: RateLimitInfo | null | undefined;
  name: string;
  now: number;
}) {
  if (info === undefined) return <span className="type-label">—</span>;
  const pct = Math.round(info?.usedPercentage ?? 0);
  const color = quietUsageColor(pct);
  return (
    <div className="grid gap-0.5">
      <div className="flex items-center gap-2">
        <LevelText value={pct} color={color} size="sm" aria-label={name} className="w-9 shrink-0">
          {pct}%
        </LevelText>
        <span aria-hidden className="min-w-0 flex-1">
          <Meter value={pct} color={color} />
        </span>
      </div>
      <span className="type-caption tabular-nums">{resetText(info, now)}</span>
    </div>
  );
}

/** When a limit resets, or is back once it is reached. */
function resetText(info: RateLimitInfo | null, now: number): string {
  if (!info) return 'no window running';
  const { reached, resetsAt } = info;
  if (reached) return resetsAt ? `reached · back ${resetClock(resetsAt, now)}` : 'reached';
  return resetsAt ? `resets ${formatResetTime(resetsAt, now)}` : '';
}

/** How old an account's figures are: a limit it hit is news of them too. */
function heardText(
  reading: AccountReading | undefined,
  hit: UsageLimitHit | undefined,
  now: number,
): string {
  const at = Math.max(reading?.heardAt ?? 0, hit?.hitAt ?? 0);
  return at ? ago(at, now) : 'unknown';
}
