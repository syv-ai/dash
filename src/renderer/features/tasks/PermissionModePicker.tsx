import React from 'react';
import { Shield, FilePen, Zap, Flame, type LucideIcon } from 'lucide-react';
import type { BypassAvailability, PermissionMode } from '@shared/types';
import { OptionPicker, type PickerWidth } from '@renderer/ui/blocks';
import type { SelectOption } from '@renderer/ui/primitives';
import { bypassUnavailableReason, MODE_LABELS } from './sessionSettingPlan';

const ICONS: Record<PermissionMode, LucideIcon> = {
  default: Shield,
  acceptEdits: FilePen,
  auto: Zap,
  bypassPermissions: Flame,
};

const OPTIONS: SelectOption<PermissionMode>[] = (
  ['default', 'acceptEdits', 'auto', 'bypassPermissions'] as const
).map((value) => ({ value, label: MODE_LABELS[value], icon: ICONS[value] }));

const DESCRIPTIONS: Record<PermissionMode, string> = {
  default: 'Prompts for every tool use',
  acceptEdits: 'Auto-accepts edits, prompts for shell',
  auto: 'A classifier approves safe actions, prompts for risky ones',
  bypassPermissions: 'Skips all permission prompts',
};

export function PermissionModePicker({
  value,
  onChange,
  /** A short line kept in view (e.g. the mode the session is in now). */
  helperText,
  width,
  bypass = null,
  offersBypass = true,
}: {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  helperText?: string;
  width?: PickerWidth;
  /** Claude Code's word on bypass for the session's folder: Yolo is off, with
   *  why, when it isn't available. Null while unknown. */
  bypass?: BypassAvailability | null;
  /** False leaves Yolo out: a session that may never take it (the orchestrator). */
  offersBypass?: boolean;
}) {
  const offReason = bypassUnavailableReason(bypass);
  // Yolo picked already (a task's setting, a new task's last choice) stays
  // pickable, and the note says why it won't hold.
  const onYolo = value === 'bypassPermissions';
  const options = !offersBypass
    ? OPTIONS.filter((o) => o.value !== 'bypassPermissions')
    : offReason && !onYolo
      ? OPTIONS.map((o) =>
          o.value === 'bypassPermissions' ? { ...o, disabled: true, disabledReason: offReason } : o,
        )
      : OPTIONS;
  return (
    <OptionPicker<PermissionMode>
      label="Permission mode"
      width={width}
      value={value}
      options={options}
      hintFor={(v) => DESCRIPTIONS[v]}
      note={helperText ?? (onYolo && offReason ? offReason : undefined)}
      onChange={onChange}
    />
  );
}
