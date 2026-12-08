import type { ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button, Tooltip } from '@renderer/ui/primitives';
import { useGitStatus } from './gitStore';
import { stageAll, unstageAll } from './actions';
import type { Chord } from '@shared/keyChord';
import { useChord } from '@renderer/state/keyboard';
import { CommitPopover } from './CommitPopover';
import type { CommitRun } from './commitRun';
import { chordKeys } from '@renderer/lib';

/** Files' footer: Stage all, Unstage all and Commit, all acting in `cwd`, the
 *  checkout whose status it counts. */
export function CommitBar({ cwd, run }: { cwd: string; run: CommitRun }) {
  const files = useGitStatus(cwd).data?.files;
  const stageChord = useChord('git.stageAll');
  const unstageChord = useChord('git.unstageAll');
  const staged = files?.filter((f) => f.staged).length ?? 0;
  const unstaged = (files?.length ?? 0) - staged;
  return (
    <div className="@container/commitbar flex h-10 shrink-0 items-center gap-1 border-t border-line px-2">
      <BulkButton
        label="Stage all"
        chord={stageChord}
        icon={<Plus size={14} strokeWidth={1.8} />}
        disabled={unstaged === 0}
        onClick={() => void stageAll(cwd)}
      />
      <BulkButton
        label="Unstage all"
        chord={unstageChord}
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
  chord,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  chord: Chord | undefined;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={{ title: label, shortcut: chord && chordKeys(chord) }}>
      <Button variant="ghost" size="sm" aria-label={label} disabled={disabled} onClick={onClick}>
        {icon}
        <span className="@max-2xs/commitbar:hidden">{label}</span>
      </Button>
    </Tooltip>
  );
}
