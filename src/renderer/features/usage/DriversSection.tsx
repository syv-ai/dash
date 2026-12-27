import { useState } from 'react';
import type { UsagePeriod } from '@shared/usageHistory';
import { plural } from '@renderer/lib';
import { useResource } from '@renderer/platform';
import { FormSection } from '@renderer/ui/blocks';
import { Segmented } from '@renderer/ui/components';
import { Meter } from '@renderer/ui/primitives';
import { usageDrivers } from './resources';

/** What the account's usage went to, by Claude Code's own reckoning, and what it says to do about each. */
export function DriversSection({
  accountId,
  accountName,
}: {
  accountId: string;
  /** Where there are several. */
  accountName?: string;
}) {
  const { data: periods, error } = useResource(usageDrivers, accountId);
  const [picked, setPicked] = useState<string | null>(null);
  const period = periods?.find(({ name }) => name === picked) ?? periods?.[0];
  if (periods && !period) return null;
  return (
    <FormSection
      title={`What drives your usage${accountName ? ` on ${accountName}` : ''}`}
      hint="Claude Code's own estimate from the sessions on this machine. Shares overlap."
      action={
        period && (
          <Segmented
            aria-label="Period"
            size="sm"
            fullWidth={false}
            value={period.name}
            options={periods!.map(({ name }) => ({ value: name, label: name }))}
            onChange={setPicked}
          />
        )
      }
    >
      {period ? (
        <Drivers period={period} />
      ) : (
        <p className="type-caption py-1">
          {error
            ? 'Claude Code did not say.'
            : 'Claude Code is working it out, which takes a few seconds…'}
        </p>
      )}
    </FormSection>
  );
}

function Drivers({ period: { requests, sessions, drivers, tops } }: { period: UsagePeriod }) {
  return (
    <div className="grid gap-3 py-1">
      {drivers.map(({ share, advice, detail }) => (
        <Meter key={advice} label={advice} value={share} detail={detail} />
      ))}
      {tops.map(({ label, names }) => (
        <p key={label} className="type-caption">
          {label}: {names}
        </p>
      ))}
      <p className="type-caption">
        {requests.toLocaleString('en')} requests in {plural(sessions, 'session')}
      </p>
    </div>
  );
}
