import React from 'react';
import type { TaskEnvPatch, TaskEnvValue } from '@shared/types';
import { ENV_KEY, envProblems } from '@shared/taskEnv';
import { Button } from '@renderer/ui/primitives';
import { EnvVarList, Field, NoteLine } from '@renderer/ui/blocks';
import { useResource } from '@renderer/platform';
import { sameEnv } from './sessionSettingChange';
import { hasKeychain } from './resources';

const HINT =
  "Environment variables for this task's session only, over Settings → Claude's. Dash's own, ANTHROPIC_*, CLAUDE_CODE_* and credentials aren't taken. Saved values aren't shown: add a variable again under its name to replace its value.";

/** Saved under a keychain this build can't open: the session waits for it. */
function unreadableNote(key: string): string {
  return `Dash can't read ${key}'s value (saved by another build of Dash or on another machine), so the session won't start: add it again under the same name.`;
}

/**
 * Task settings' Environment: the task's env vars as a draft, with Apply while
 * it differs (applying restarts a running session, as for Folders). Saved
 * values stay in main (D159); the draft holds null for each.
 */
export function EnvVarsField({
  value,
  onChange,
  saved,
  onApply,
}: {
  value: TaskEnvPatch;
  onChange: (value: TaskEnvPatch) => void;
  saved: Readonly<Record<string, TaskEnvValue>>;
  onApply: (env: TaskEnvPatch) => void;
}) {
  const keychain = useResource(hasKeychain, 'app').data;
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
    ...unreadable.map((key) => (
      <NoteLine key={`unreadable:${key}`} tone="fail">
        {unreadableNote(key)}
      </NoteLine>
    )),
    ...(keychain === false
      ? [
          <NoteLine key="keychain" tone="warn">
            This system has no keychain, so these values are stored unencrypted.
          </NoteLine>,
        ]
      : []),
  ];
  return (
    <Field as="div" label="Environment" hint={HINT} note={notes.length > 0 ? notes : undefined}>
      <EnvVarList<string | null>
        value={value}
        onChange={onChange}
        canAdd={(name) => ENV_KEY.test(name)}
      />
      {dirty && (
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
