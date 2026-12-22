import React from 'react';
import { Plus, X } from 'lucide-react';
import { addDirProblem, normalizeAddDirs, sameAddDirs } from '@shared/addDirs';
import { pickFolder } from '@renderer/platform';
import { Button } from '@renderer/ui/primitives';
import { Field, NoteLine, PathInput } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { SESSION_SUBJECT, type SessionOwner } from './sessionSettingPlan';

const hintFor = (session: SessionOwner) =>
  `More folders Claude may read and edit in ${SESSION_SUBJECT[session]}'s session (claude --add-dir), each a full path. Claude Code must trust each one: if it doesn't yet, ${SESSION_SUBJECT[session]} asks you to accept its trust prompt for that folder.`;

/**
 * A task's extra folders (`--add-dir`). With `saved` and `onApply` an Apply
 * button shows while the draft differs: applying restarts a running session,
 * so it is one deliberate step, not a restart per keystroke.
 */
export function AddDirsField({
  value,
  onChange,
  saved,
  onApply,
  session = 'task',
  hint = hintFor(session),
}: {
  value: string[];
  onChange: (value: string[]) => void;
  saved?: string[];
  onApply?: (folders: string[]) => void;
  /** Whose session they are for, as the ⓘ names it. */
  session?: SessionOwner;
  hint?: string;
}) {
  const problems = value.map(addDirProblem).filter((p): p is string => !!p);
  const dirty = !!onApply && !sameAddDirs(value, saved);
  const set = (i: number, folder: string) => onChange(value.map((f, j) => (j === i ? folder : f)));
  return (
    <Field
      group
      label="Folders"
      hint={hint}
      note={
        problems.length > 0
          ? problems.map((p) => (
              <NoteLine key={p} tone="fail">
                {p}
              </NoteLine>
            ))
          : undefined
      }
    >
      {value.map((folder, i) => (
        <div key={i} className="flex min-w-0 items-center gap-1">
          <PathInput
            className="flex-1"
            aria-label={`Folder ${i + 1}`}
            placeholder="/path/to/folder"
            pickerTitle="Choose a folder…"
            value={folder}
            onValueChange={(f) => set(i, f)}
            pickFolder={pickFolder}
          />
          <IconButton
            size="sm"
            title="Remove folder"
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => onChange([...value, ''])}>
          <Plus size={14} strokeWidth={1.8} />
          Add folder
        </Button>
        {dirty && (
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto"
            disabled={problems.length > 0}
            onClick={() => onApply?.(normalizeAddDirs(value))}
          >
            Apply
          </Button>
        )}
      </div>
    </Field>
  );
}
