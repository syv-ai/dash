import { CornerDownRight } from 'lucide-react';
import type { Task } from '@shared/types';
import { OptionPicker, type PickerWidth } from '@renderer/ui/blocks';

const TOP_LEVEL = 'top-level';

const HINT =
  "It sits under that task in the sidebar. That task's agent, with Dash access, sees and steers it as one it created, and can archive it, never delete it.";

/** Which main task a task goes under: one of `mainTasks`, or with `topLevel` none (null). */
export function MainTaskPicker({
  mainTasks,
  value,
  topLevel = false,
  width,
  onChange,
}: {
  mainTasks: readonly Task[];
  value: string | null;
  /** Offer "None": the project's top level. */
  topLevel?: boolean;
  width?: PickerWidth;
  onChange: (mainTaskId: string | null) => void;
}) {
  return (
    <OptionPicker<string>
      label="Main task"
      icon={CornerDownRight}
      width={width}
      value={value ?? TOP_LEVEL}
      options={[
        ...(topLevel ? [{ value: TOP_LEVEL, label: 'None' }] : []),
        ...mainTasks.map((t) => ({ value: t.id, label: t.name })),
      ]}
      hintFor={(picked) =>
        picked === TOP_LEVEL ? `Pick a task to put this one under it. ${HINT}` : HINT
      }
      onChange={(picked) => onChange(picked === TOP_LEVEL ? null : picked)}
    />
  );
}
