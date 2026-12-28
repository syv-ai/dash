import { InfoTip } from '@renderer/ui/components';
import { dockIn, useDocks } from './dockStore';

/** Said of a Claude Code newer than the one Dash was checked with; nothing for any other. */
export function VersionUntested({ taskId }: { taskId: string }) {
  const claude = useDocks((s) => dockIn(s, taskId).version);
  if (!claude?.isUntested) return null;
  return (
    <span className="type-caption flex min-w-0 items-center gap-1">
      <span className="truncate">Version untested</span>
      <InfoTip
        label="About this version"
        content={`This session runs Claude Code ${claude.version}. Dash was last checked with ${claude.checked}, so a dialog may look plainer here.`}
      />
    </span>
  );
}
