import React from 'react';
import { Gauge } from 'lucide-react';
import {
  DEFAULT_EFFORTS,
  EFFORT_LABELS,
  TASK_EFFORTS,
  defaultEffortFrom,
  type DefaultEffort,
  type TaskEffort,
} from '@shared/effort';
import { OptionPicker, type PickerWidth } from '@renderer/ui/blocks';
import type { SelectOption } from '@renderer/ui/primitives';
import { useSettings } from '@renderer/state/settings';
import { SESSION_SUBJECT, type SessionOwner } from './sessionSettingPlan';

type Choice = TaskEffort | 'default';

const DESCRIPTIONS: Record<TaskEffort, string> = {
  low: 'Quick exchanges you review each step of (claude --effort low).',
  medium: 'Everyday work (claude --effort medium).',
  high: 'Work where verification matters, like a bug in an existing codebase (claude --effort high).',
  xhigh: 'Deeper reasoning at higher token spend (claude --effort xhigh).',
  max: 'Hard problems to work through alone; can overthink (claude --effort max).',
  ultracode:
    'X-High with ultracode: Claude plans a multi-agent workflow for each substantive task. More tokens, slower (claude --effort ultracode).',
};

const FALLS_BACK = 'A model without a level runs at the highest it has below it.';

/** What a session's picker's ⓘ says for a choice. */
function effortHint(value: Choice, def: TaskEffort | null, session: SessionOwner): string {
  if (value !== 'default') return `${DESCRIPTIONS[value]} ${FALLS_BACK}`;
  const own = `Pick one to give ${SESSION_SUBJECT[session]} its own.`;
  return def
    ? `Settings → Claude's effort, ${EFFORT_LABELS[def]} now. ${own}`
    : `Settings → Claude's effort, Auto now: Claude Code decides. ${own}`;
}

/**
 * A task's effort, one settings row beside Model: Claude Code's levels plus
 * Ultracode, or Default (Settings → Claude's, named). `null` is Default.
 */
export function EffortPicker({
  value,
  onChange,
  width,
  session = 'task',
}: {
  value: TaskEffort | null;
  onChange: (effort: TaskEffort | null) => void;
  width?: PickerWidth;
  /** Whose effort it is, as its ⓘ names it. */
  session?: SessionOwner;
}) {
  const def = defaultEffortFrom(useSettings((s) => s.effortLevel));
  const options: SelectOption<Choice>[] = [
    { value: 'default', label: def ? `Default (${EFFORT_LABELS[def]})` : 'Default' },
    ...TASK_EFFORTS.map((e) => ({ value: e, label: EFFORT_LABELS[e] })),
  ];
  return (
    <OptionPicker<Choice>
      label="Effort"
      icon={Gauge}
      width={width}
      value={value ?? 'default'}
      options={options}
      hintFor={(v) => effortHint(v, def, session)}
      onChange={(v) => onChange(v === 'default' ? null : v)}
    />
  );
}

const DEFAULT_OPTIONS: SelectOption<DefaultEffort>[] = DEFAULT_EFFORTS.map((e) => ({
  value: e,
  label: e === 'auto' ? 'Auto' : EFFORT_LABELS[e],
}));

const APPLIES =
  'Applies to tasks that keep Default in their own Effort; a session gets it when it starts or restarts.';

/** What the default's ⓘ says for a level. */
function defaultEffortHint(value: DefaultEffort): string {
  return value === 'auto'
    ? `Claude Code decides how much Claude reasons. ${APPLIES}`
    : `${DESCRIPTIONS[value]} ${APPLIES} ${FALLS_BACK}`;
}

/**
 * Settings → Claude's effort, the one a task on Default runs at: Claude Code's
 * levels plus Ultracode, or Auto (Claude Code decides).
 */
export function DefaultEffortPicker({
  value,
  onChange,
}: {
  value: DefaultEffort;
  onChange: (effort: DefaultEffort) => void;
}) {
  return (
    <OptionPicker<DefaultEffort>
      label="Effort"
      icon={Gauge}
      value={value}
      options={DEFAULT_OPTIONS}
      hintFor={defaultEffortHint}
      onChange={onChange}
    />
  );
}
