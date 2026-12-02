import { RefreshCw } from 'lucide-react';
import { ago } from '@shared/time';
import { useMinuteClock, useResource } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { Button, Code, Meter, TextLink } from '@renderer/ui/primitives';
import { ErrorText } from '@renderer/ui/components';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { releaseUrl } from './releases';
import { dashVersion } from './resources';
import { updateHeadline } from './updateStatus';

/** Settings › Updates: where the updater has got to, and how it behaves. */
export function UpdatesTab({
  onShowWhatsNew,
}: {
  /** The running version's release notes. */
  onShowWhatsNew: (version: string) => void;
}) {
  const appVersion = useResource(dashVersion, 'app').data ?? '';
  const status = useRuntime((s) => s.updateStatus);
  const check = useRuntime((s) => s.checkForUpdates);
  const install = useRuntime((s) => s.installUpdate);
  const autoUpdate = useSettings((s) => s.autoUpdateEnabled);
  const setAutoUpdate = useSettings((s) => s.setAutoUpdateEnabled);
  const announce = useSettings((s) => s.updateNotificationsEnabled);
  const setAnnounce = useSettings((s) => s.setUpdateNotificationsEnabled);
  const now = useMinuteClock();
  const busy = status?.state === 'checking' || status?.state === 'downloading';

  return (
    <>
      <FormSection>
        <SettingRow
          label={updateHeadline(status)}
          note={
            <span className="tabular-nums">
              {appVersion ? `Dash ${appVersion}` : 'Loading…'}
              {appVersion && (
                <>
                  {' · '}
                  <TextLink onClick={() => onShowWhatsNew(appVersion)}>What&rsquo;s new</TextLink>
                </>
              )}
              {status?.lastCheckAt ? ` · checked ${ago(status.lastCheckAt, now, 'long')}` : ''}
            </span>
          }
          control={
            status?.state === 'ready' ? (
              <Button size="sm" onClick={() => void install()}>
                <RefreshCw size={14} strokeWidth={1.8} />
                Restart to update
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void check()}
                disabled={!status?.initialized || busy}
              >
                Check now
              </Button>
            )
          }
        >
          {status?.state === 'downloading' && (
            <Meter role="progressbar" value={status.percent ?? 0} aria-label="Downloading update" />
          )}
          {status?.lastError && (
            <div className="type-caption grid gap-0.5">
              <ErrorText>{status.lastError}</ErrorText>
              <p>
                Details: <Code>logs/updater.log</Code> in Dash&rsquo;s data folder.
              </p>
            </div>
          )}
          {status?.availableVersion && (
            <p className="type-caption">
              <TextLink href={releaseUrl(status.availableVersion)}>
                What&rsquo;s new in {status.availableVersion}
              </TextLink>
            </p>
          )}
        </SettingRow>
      </FormSection>

      <FormSection title="Behaviour">
        <SwitchField
          label="Update automatically"
          hint="Downloads in the background and installs when you quit."
          checked={autoUpdate}
          onCheckedChange={setAutoUpdate}
        />
        <SwitchField
          label="Announce new versions"
          hint="After an update, show what changed."
          checked={announce}
          onCheckedChange={setAnnounce}
        />
      </FormSection>
    </>
  );
}
