import { AlertCircle } from 'lucide-react';
import { useResource } from '@renderer/platform';
import { Code, Notice, TextLink } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { setTelemetryEnabled, telemetryStatus } from './resources';
import { DASH_REPO_URL } from '@shared/urls';

/** PostHog's public, read-only share of the dashboard behind `docs/telemetry.md`. */
const TELEMETRY_DASHBOARD_URL = 'https://eu.posthog.com/shared/P-4kS1b8eR5ntVTBWAOtgMb5aI7mxw';
/** Every event and property Dash sends, and where it goes. */
const TELEMETRY_DOC_URL = `${DASH_REPO_URL}/blob/main/docs/telemetry.md`;

export function TelemetryTab() {
  const {
    enabled = true,
    envDisabled = false,
    realData = false,
  } = useResource(telemetryStatus, 'telemetry').data ?? {};

  return (
    <>
      <FormSection>
        <SwitchField
          label="Send anonymous usage data"
          hint={{
            title: 'Counts, never content',
            body: 'How Dash is used and where it fails, as counts and rough durations. Never code, paths, prompts or anything personal.',
          }}
          checked={enabled && !envDisabled && !realData}
          disabled={envDisabled}
          locked={realData}
          helperText={
            realData
              ? "Off for this dev run on the installed Dash's data, which sends nothing as that app."
              : undefined
          }
          onCheckedChange={setTelemetryEnabled}
        >
          {envDisabled && (
            <Notice icon={<AlertCircle size={14} strokeWidth={1.8} />}>
              Turned off by the <Code>TELEMETRY_ENABLED</Code> environment variable.
            </Notice>
          )}
        </SwitchField>
      </FormSection>

      <FormSection>
        <SettingRow
          label={<TextLink href={TELEMETRY_DASHBOARD_URL}>Public dashboard</TextLink>}
          hint="What we see, live, read-only on PostHog."
        />
        <SettingRow
          label={<TextLink href={TELEMETRY_DOC_URL}>What we collect</TextLink>}
          hint="Every event and property Dash sends, and where it goes."
        />
      </FormSection>
    </>
  );
}
