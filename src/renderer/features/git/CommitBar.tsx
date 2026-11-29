import type { ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button, Tooltip } from '@renderer/ui/primitives';
import { useGitStatus } from './gitStore';
import { stageAll, unstageAll } from './actions';
import { useSettings } from '@renderer/state/settings';
import { CommitPopover } from './CommitPopover';
import type { CommitRun } from './commitRun';
import { getBindingKeys, type KeyBinding } from '@renderer/lib';

/** Files' footer: Stage all, Unstage all and Commit, all acting in `cwd`, the
 *  checkout whose status it counts. */
export function CommitBar({ cwd, run }: { cwd: string; run: CommitRun }) {
  const files = useGitStatus(cwd).data?.files;
  const keybindings = useSettings((s) => s.keybindings);
  const staged = files?.filter((f) => f.staged).length ?? 0;
  const unstaged = (files?.length ?? 0) - staged;
  return (
    <div className="@container/commitbar flex h-10 shrink-0 items-center gap-1 border-t border-line px-2">
      <BulkButton
        label="Stage all"
        binding={keybindings.stageAll}
        icon={<Plus size={14} strokeWidth={1.8} />}
        disabled={unstaged === 0}
        onClick={() => void stageAll(cwd)}
      />
      <BulkButton
        label="Unstage all"
        binding={keybindings.unstageAll}
        icon={<Minus size={14} strokeWidth={1.8} />}
        disabled={staged === 0}
        onClick={() => void unstageAll(cwd)}
      />
      <div className="ml-auto">
        <CommitPopover cwd={cwd} run={run} />
      </div>
    </div>
  );
}

function BulkButton({
  label,
  binding,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  binding: KeyBinding | undefined;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={{ title: label, shortcut: binding && getBindingKeys(binding) }}>
      <Button variant="ghost" size="sm" aria-label={label} disabled={disabled} onClick={onClick}>
        {icon}
        <span className="@max-2xs/commitbar:hidden">{label}</span>
      </Button>
    </Tooltip>
  );
}
