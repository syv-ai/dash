import { CircleArrowUp, Hourglass, RefreshCw } from 'lucide-react';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { IconButton } from '@renderer/ui/components';
import { updateIndicator, type UpdateIndicator } from './claudeUpdateCopy';

const ICONS: Record<UpdateIndicator['kind'], React.ReactNode> = {
  available: <CircleArrowUp size={14} strokeWidth={1.8} />,
  waiting: <Hourglass size={14} strokeWidth={1.8} />,
  restarting: <RefreshCw size={14} strokeWidth={1.8} className="motion-safe:animate-spin" />,
};

/** The sidebar's Claude Code update icon (`updateIndicator`); it opens the restart dialog. */
export function ClaudeUpdateButton() {
  const indicator = updateIndicator(useRuntime((s) => s.claudeUpdate));
  const setOpen = useUi((s) => s.setClaudeUpdateOpen);
  if (!indicator) return null;
  return (
    <IconButton
      title={indicator.title}
      description={indicator.description}
      onClick={() => setOpen(true)}
    >
      {ICONS[indicator.kind]}
    </IconButton>
  );
}
