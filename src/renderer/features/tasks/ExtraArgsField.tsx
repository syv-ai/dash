import React, { useMemo } from 'react';
import { extraArgsMessages, validateExtraArgs } from '@shared/extraArgs';
import { Field, NoteLine } from '@renderer/ui/blocks';
import { Input } from '@renderer/ui/primitives';
import { SESSION_SUBJECT, type SessionOwner } from './sessionSettingPlan';

const hintFor = (session: SessionOwner) =>
  `Your own claude flags for ${SESSION_SUBJECT[session]}'s session, after Dash's (e.g. --chrome). Quote like a shell; nothing is expanded. Flags Dash sets itself, like permissions and model, are refused and point to their picker.`;

/**
 * A task's extra `claude` arguments, checked as typed (validateExtraArgs). A
 * labelled field, not a settings row: a command line wants the column's width.
 * `onCommit` fires on Enter or blur, only for a line that can be passed.
 */
export function ExtraArgsField({
  value,
  onChange,
  onCommit,
  label = 'Extra arguments',
  session = 'task',
  hint = hintFor(session),
}: {
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  label?: string;
  hint?: string;
  /** Whose session they are for, as the ⓘ names it: the orchestrator's refuses more flags. */
  session?: SessionOwner;
}) {
  const check = useMemo(() => validateExtraArgs(value, session), [value, session]);
  const messages = extraArgsMessages(check);
  const commit = () => {
    if (check.ok) onCommit?.(value);
  };
  return (
    <Field
      label={label}
      hint={hint}
      note={
        messages.length > 0
          ? messages.map((m) => (
              <NoteLine key={m.text} tone={m.tone}>
                {m.text}
              </NoteLine>
            ))
          : undefined
      }
    >
      <Input
        mono
        value={value}
        aria-invalid={!check.ok}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        placeholder="--chrome"
        onChange={(e) => onChange(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
    </Field>
  );
}
