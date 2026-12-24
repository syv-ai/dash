import { RefreshCw } from 'lucide-react';
import { ago } from '@shared/time';
import { useMinuteClock, useResource } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { Button, Code, Meter, TextLink, ErrorText } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { releaseUrl } from './releases';
import { dashVersion } from './resources';
import { useAppUpdate } from './store';
import { failureLine, includesLine, restartLabel, updateHeadline } from './updateStatus';

/** Settings › Updates: where the updater has got to, and how it behaves. */
export function UpdatesTab({
  onShowWhatsNew,
}: {
  /** The running version's release notes. */
  onShowWhatsNew: (version: string) => void;
}) {
  const appVersion = useResource(dashVersion, 'app').data ?? '';
  const status = useAppUpdate((s) => s.status);
  const check = useAppUpdate((s) => s.check);
  const install = useAppUpdate((s) => s.install);
  const autoUpdate = useSettings((s) => s.autoUpdateEnabled);
  const setAutoUpdate = useSettings((s) => s.setAutoUpdateEnabled);
  const announce = useSettings((s) => s.updateNotificationsEnabled);
  const setAnnounce = useSettings((s) => s.setUpdateNotificationsEnabled);
  const now = useMinuteClock();
  const includes = includesLine(status?.newest ?? null);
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
            status?.installable ? (
              <Button
                size="sm"
                variant={status.state === 'ready' ? 'primary' : 'secondary'}
                onClick={() => void install()}
              >
                <RefreshCw size={14} strokeWidth={1.8} />
                {restartLabel(status)}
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
          {(status?.failed || status?.lastError) && (
            <div className="type-caption grid gap-0.5">
              {status.failed && (
                <>
                  <ErrorText>{failureLine(status.failed)}</ErrorText>
                  <p>{status.failed.error}</p>
                </>
              )}
              {status.lastError && <ErrorText>{status.lastError}</ErrorText>}
              <p>
                Details: <Code>logs/updater.log</Code> in Dash&rsquo;s data folder.
              </p>
            </div>
          )}
          {status?.newest && (
            <p className="type-caption tabular-nums">
              {includes && <>{includes} · </>}
              <TextLink href={releaseUrl(status.newest.version)}>
                What&rsquo;s new in {status.newest.version}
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
