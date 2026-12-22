import React from 'react';
import type { TaskEnvChange, TaskEnvValue } from '@shared/taskEnv';
import { ENV_KEY, envProblems, unreadableEnvMessage } from '@shared/taskEnv';
import { Button } from '@renderer/ui/primitives';
import { EnvVarList, Field, NoteLine } from '@renderer/ui/blocks';
import { useResource } from '@renderer/platform';
import { sameEnv, SESSION_SUBJECT, type SessionOwner } from './sessionSettingPlan';
import { secretStorage } from './resources';

const hintFor = (session: SessionOwner) =>
  `Environment variables for ${SESSION_SUBJECT[session]}'s session only, over Settings → Claude's. Dash's own, ANTHROPIC_*, CLAUDE_CODE_* and credentials aren't taken. Saved values aren't shown: add a variable again under its name to replace its value.`;

/**
 * Task settings' Environment: the task's env vars as a draft, with Apply while
 * it differs (applying restarts a running session, as for Folders). Saved
 * values stay in main, kept like the ADO token; the draft holds null for each.
 */
export function EnvVarsField({
  value,
  onChange,
  saved,
  onApply,
  session,
}: {
  value: TaskEnvChange;
  onChange: (value: TaskEnvChange) => void;
  saved: Readonly<Record<string, TaskEnvValue>>;
  onApply: (env: TaskEnvChange) => void;
  /** Whose session they are for, as the ⓘ names it. */
  session: SessionOwner;
}) {
  const storage = useResource(secretStorage, 'app');
  // A failed answer reads as read-only: a write could reach the installed app's values.
  const writable = storage.status !== 'error' && storage.data?.writable === true;
  const problems = envProblems(value, 'person');
  const unreadable = Object.keys(value).filter(
    (key) => value[key] === null && saved[key] === 'unreadable',
  );
  const dirty = !sameEnv(saved, value);
  const notes = [
    ...problems.map((p) => (
      <NoteLine key={`problem:${p.key}`} tone="fail">
        {p.problem}
      </NoteLine>
    )),
    ...(unreadable.length > 0
      ? [
          <NoteLine key="unreadable" tone="fail">
            {unreadableEnvMessage(unreadable)}
          </NoteLine>,
        ]
      : []),
    ...(storage.data && !storage.data.writable
      ? [
          <NoteLine key="writable" tone="warn">
            A dev run on the installed app&apos;s data can&apos;t change task environment variables.
            Change them in the installed Dash.
          </NoteLine>,
        ]
      : []),
    ...(storage.data?.keychain === false
      ? [
          <NoteLine key="keychain" tone="warn">
            This system has no keychain, so these values are stored unencrypted.
          </NoteLine>,
        ]
      : []),
  ];
  return (
    <Field
      group
      label="Environment"
      hint={hintFor(session)}
      note={notes.length > 0 ? notes : undefined}
    >
      <EnvVarList<string | null>
        value={value}
        onChange={onChange}
        canAdd={(name) => ENV_KEY.test(name)}
        readOnly={!writable}
      />
      {writable && dirty && (
        <div className="flex items-center">
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto"
            disabled={problems.length > 0}
            onClick={() => onApply(value)}
          >
            Apply
          </Button>
        </div>
      )}
    </Field>
  );
}
