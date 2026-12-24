import { useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { Button, Meter, FailMark } from '@renderer/ui/primitives';
import { IconButton, TruncatedText } from '@renderer/ui/components';
import { useAppUpdate } from './store';
import { failureLine, includesLine, restartLabel, updateName } from './updateStatus';

/**
 * Persistent update surface at the foot of the sidebar. It stays put until the
 * user acts: a passing toast is easy to miss, and a check every four hours
 * would stack a fresh one on the last.
 *
 * Silent unless there is something to say — idle and checking render nothing.
 * The ready and failed notices can be closed for the rest of the session
 * (Settings → Updates still offers the restart); a newer version replaces them
 * and shows again.
 */
export function UpdateBanner() {
  const status = useAppUpdate((s) => s.status);
  const installUpdate = useAppUpdate((s) => s.install);
  const check = useAppUpdate((s) => s.check);
  const dismissedVersion = useAppUpdate((s) => s.dismissedVersion);
  const [installing, setInstalling] = useState(false);

  if (!status || !status.initialized) return null;

  const versionKey = status.newest?.version ?? '';
  const dismissed = dismissedVersion === versionKey;
  const onClose = () => useAppUpdate.setState({ dismissedVersion: versionKey });

  // A failed check is not worth a banner — Settings → Updates carries the
  // error. Only a failure that stranded a known update earns the interruption.
  const stranded = status.state === 'available' ? status.failed : null;

  const restart = (variant: 'primary' | 'secondary') => (
    <Button
      size="sm"
      variant={variant}
      className="w-full mt-2"
      disabled={installing}
      onClick={() => {
        setInstalling(true);
        void installUpdate().finally(() => setInstalling(false));
      }}
    >
      <RefreshCw size={14} strokeWidth={1.8} />
      {installing ? 'Restarting…' : restartLabel(status)}
    </Button>
  );

  if (status.state === 'downloading') {
    const version = updateName(status.newest);
    return (
      <Shell>
        <div className="flex items-center gap-2">
          <Download size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
          <span className="type-body truncate">Downloading {version}…</span>
          {status.percent !== null && (
            <span className="type-label ml-auto tabular-nums">{status.percent}%</span>
          )}
        </div>
        <Meter
          role="progressbar"
          value={status.percent ?? 0}
          className="mt-2"
          aria-label={`Downloading ${version}`}
        />
        {status.installable && restart('secondary')}
      </Shell>
    );
  }

  if (status.state === 'ready' && !dismissed) {
    const includes = includesLine(status.newest);
    return (
      <Shell onClose={onClose}>
        <p className="type-body pr-6">{updateName(status.newest, 'An update')} is ready.</p>
        {includes && <p className="type-caption mt-0.5 tabular-nums">{includes}</p>}
        <p className="type-caption mt-0.5">Your sessions re-attach after restarting.</p>
        {restart('primary')}
      </Shell>
    );
  }

  if (stranded && !dismissed) {
    return (
      <Shell onClose={onClose}>
        <div className="flex items-start gap-2 pr-6">
          <FailMark className="mt-0.5" />
          <div className="min-w-0">
            <p className="type-body">{failureLine(stranded)}.</p>
            <p className="type-caption mt-0.5">
              <TruncatedText text={stranded.error} />
            </p>
          </div>
        </div>
        <Button size="sm" variant="secondary" className="w-full mt-2" onClick={() => void check()}>
          Try again
        </Button>
      </Shell>
    );
  }

  return null;
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className="shrink-0 px-2 pt-2">
      <div className="relative rounded-lg bg-hover px-3 py-2.5">
        {onClose && (
          <IconButton
            title="Dismiss"
            size="sm"
            onClick={onClose}
            className="absolute top-1.5 right-1.5"
          >
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        )}
        {children}
      </div>
    </div>
  );
}
