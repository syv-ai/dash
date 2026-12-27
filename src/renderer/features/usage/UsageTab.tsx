import React from 'react';
import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import type { RateLimitInfo } from '@shared/rateLimits';
import { LIMIT_KEYS, resetClock } from '@shared/rateLimits';
import { quietUsageColor } from './usageColor';
import { useAccounts } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { useMinuteClock } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { formatCost, formatResetTime, formatTokens, plural } from '@renderer/lib';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { Input, Meter, TextLink } from '@renderer/ui/primitives';
import { useProjects } from '@renderer/state/projects';
import { AccountLimitsTable } from './AccountLimitsTable';
import { LIMIT_LABELS } from './levels';
import { ActivitySection } from './ActivitySection';
import { DriversSection } from './DriversSection';
import { useTaskAccount } from './taskLimits';
import { useTokenStats } from './tokenStats';

/** A limit's meter; a window that isn't running (it reset, and no message
 *  has started the next) reads 0%, as in the task sidebar, not "-". */
function LimitMeter({
  label,
  info,
  now,
}: {
  label: string;
  info: RateLimitInfo | null;
  now: number;
}) {
  const pct = info?.usedPercentage ?? 0;
  const detail = info?.reached
    ? `reached · resets at ${info.resetsAt ? resetClock(info.resetsAt, now) : 'its reset'}`
    : info?.resetsAt
      ? `resets ${formatResetTime(info.resetsAt, now)}`
      : info
        ? undefined
        : 'starts with the next message';
  return <Meter label={label} value={pct} color={quietUsageColor(pct)} detail={detail} />;
}

/** The only account's limits as meters; from two up, the table of every account's. */
function RateLimits({ now }: { now: number }) {
  const hasSeveral = useAccounts((s) => s.accounts.length > 1);
  const limits = useRuntime((s) => s.limitUsage[DEFAULT_ACCOUNT_ID]?.shown);
  return (
    <FormSection
      title="Rate limits"
      hint="The figures come with a reply from Claude, and nothing refreshes them in between."
      action={
        hasSeveral && (
          <TextLink onClick={() => useUi.getState().openSettings('claude-code')}>Accounts</TextLink>
        )
      }
    >
      {hasSeveral ? (
        <AccountLimitsTable now={now} />
      ) : limits ? (
        <div className="grid gap-3">
          {LIMIT_KEYS.map((key) => {
            const info = limits[key];
            return (
              info !== undefined && (
                <LimitMeter key={key} label={LIMIT_LABELS[key]} info={info} now={now} />
              )
            );
          })}
        </div>
      ) : (
        <p className="type-caption py-1">Shown after the first reply from the API.</p>
      )}
    </FormSection>
  );
}

export function UsageTab() {
  const globalTokenStats = useTokenStats((s) => s.global);
  const thresholds = useSettings((s) => s.usageThresholds);
  const setThresholds = useSettings((s) => s.setUsageThresholds);
  const showRateLimits = useSettings((s) => s.showRateLimits);
  const setShowRateLimits = useSettings((s) => s.setShowRateLimits);
  const showPace = useSettings((s) => s.showPace);
  const setShowPace = useSettings((s) => s.setShowPace);
  const showUsageInline = useSettings((s) => s.showUsageInline);
  const setShowUsageInline = useSettings((s) => s.setShowUsageInline);
  const showTaskTokens = useSettings((s) => s.showTaskTokens);
  const setShowTaskTokens = useSettings((s) => s.setShowTaskTokens);
  const showTaskCost = useSettings((s) => s.showTaskCost);
  const setShowTaskCost = useSettings((s) => s.setShowTaskCost);
  const showProjectTokens = useSettings((s) => s.showProjectTokens);
  const setShowProjectTokens = useSettings((s) => s.setShowProjectTokens);
  const now = useMinuteClock();
  // The open task's account, which the table of limits marks too.
  const accountId = useTaskAccount(useProjects((s) => s.activeTaskId));
  const accountName = useAccounts((s) =>
    s.accounts.length > 1 ? s.accounts.find(({ id }) => id === accountId)?.name : undefined,
  );

  return (
    <>
      <FormSection>
        <SettingRow
          label={`Tokens across ${plural(globalTokenStats.taskCount, 'task')}`}
          hint="Cost is worked out from the token counts."
          control={
            <span className="type-heading tabular-nums">
              {formatTokens(globalTokenStats.totalTokens)} ·{' '}
              {formatCost(globalTokenStats.totalCostUsd)}
            </span>
          }
        />
      </FormSection>

      <RateLimits now={now} />

      {accountId && (
        <>
          <DriversSection accountId={accountId} accountName={accountName} />
          <ActivitySection accountId={accountId} accountName={accountName} now={now} />
        </>
      )}

      <FormSection title="Display">
        <SwitchField
          label="Show rate limits"
          hint="The 5-hour and weekly limits in the task sidebar's usage row."
          checked={showRateLimits}
          onCheckedChange={setShowRateLimits}
        />
        <SwitchField
          label="Show pace"
          hint="How fast those limits are being used, once there's enough data."
          checked={showPace}
          onCheckedChange={setShowPace}
          disabled={!showRateLimits}
        />
        <SwitchField
          label="Show context usage"
          hint="The session's context-window use, first in the usage row."
          checked={showUsageInline}
          onCheckedChange={setShowUsageInline}
        />
        <SwitchField
          label="Show task tokens"
          hint="The task's token count in its header."
          checked={showTaskTokens}
          onCheckedChange={setShowTaskTokens}
        />
        <SwitchField
          label="Show task cost"
          hint="The cost in dollars beside the token count."
          checked={showTaskCost}
          onCheckedChange={setShowTaskCost}
          disabled={!showTaskTokens}
        />
        <SwitchField
          label="Show project tokens on hover"
          hint="A project's or main task's token total when you hover its row in the sidebar."
          checked={showProjectTokens}
          onCheckedChange={setShowProjectTokens}
        />
      </FormSection>

      <FormSection
        title="Alerts"
        hint="Notify when usage passes a percentage. Leave blank for no alert."
      >
        <ThresholdRow
          label="Context window"
          value={thresholds.contextPercentage}
          placeholder="80"
          onChange={(v) => setThresholds({ ...thresholds, contextPercentage: v })}
        />
        <ThresholdRow
          label="5-hour limit"
          value={thresholds.fiveHourPercentage}
          onChange={(v) => setThresholds({ ...thresholds, fiveHourPercentage: v })}
        />
        <ThresholdRow
          label="Weekly limit"
          value={thresholds.sevenDayPercentage}
          onChange={(v) => setThresholds({ ...thresholds, sevenDayPercentage: v })}
        />
      </FormSection>
    </>
  );
}

function ThresholdRow({
  label,
  value,
  placeholder = 'Off',
  onChange,
}: {
  label: string;
  value: number | null;
  placeholder?: string;
  onChange: (v: number | null) => void;
}) {
  const id = React.useId();
  return (
    <SettingRow
      label={label}
      htmlFor={id}
      control={
        <span className="flex items-center gap-1.5">
          <Input
            id={id}
            type="number"
            min={0}
            max={100}
            step={5}
            value={value ?? ''}
            placeholder={placeholder}
            onChange={(e) => {
              const raw = e.target.value;
              const n = Number(raw);
              onChange(raw === '' || !Number.isFinite(n) || n < 0 ? null : Math.min(100, n));
            }}
            className="w-16 text-right"
          />
          <span className="type-caption">%</span>
        </span>
      }
    />
  );
}
