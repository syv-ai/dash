import React from 'react';
import { Sparkles } from 'lucide-react';
import type { TaskModel } from '@shared/types';
import { OptionPicker, type PickerWidth } from '@renderer/ui/blocks';
import type { SelectOption } from '@renderer/ui/primitives';
import { MODEL_LABELS } from './sessionSettingPlan';

const OPTIONS: SelectOption<TaskModel>[] = (
  Object.entries(MODEL_LABELS) as [TaskModel, string][]
).map(([value, label]) => ({ value, label }));

const DESCRIPTIONS: Record<TaskModel, string> = {
  default: 'Uses your Claude Code model setting (no --model)',
  opus: 'Most capable — deep reasoning and long-horizon work',
  sonnet: 'Balanced speed and intelligence',
  haiku: 'Fastest and most economical',
  fable: 'Frontier model for the hardest tasks',
};

export function ModelPicker({
  value,
  onChange,
  'aria-label': name,
  /** A short line kept in view (e.g. the model the session is on now). */
  helperText,
  width,
}: {
  value: TaskModel;
  onChange: (model: TaskModel) => void;
  helperText?: string;
  width?: PickerWidth;
  /** The select's name where another picker of the page is a "Model" too. */
  'aria-label'?: string;
}) {
  return (
    <OptionPicker<TaskModel>
      label="Model"
      aria-label={name}
      icon={Sparkles}
      width={width}
      value={value}
      options={OPTIONS}
      hintFor={(v) => DESCRIPTIONS[v]}
      note={helperText}
      onChange={onChange}
    />
  );
}
