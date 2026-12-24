import React, { useId } from 'react';
import { type ConfigureValues } from './configureValues';
import { PermissionModePicker } from '@renderer/features/tasks/views';
import { Expandable } from '@renderer/ui/components';
import { Field, FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { Input, Textarea } from '@renderer/ui/primitives';
import { useControlInfo } from '@renderer/features/control';

const APPEND_HINT =
  "Added to the end of Claude Code's system prompt in every task's session (claude --append-system-prompt), unlike the context prompt, which opens a new task's first message. A session takes it when it starts or restarts, not when a sleeping one wakes. A resumed conversation keeps the prompt it was first sent with, so a change reaches a running task only after its next compaction (/compact).";

interface ConfigureFormProps {
  value: ConfigureValues;
  onChange: (next: ConfigureValues) => void;
  /** Hide the path-derived name field when the caller renders its own (rare). */
  showName?: boolean;
  /** What an empty base branch falls back to: the project's detected default. */
  baseRefPlaceholder?: string;
}

/** A project's `.dash/config.json`: its name and the new-task defaults, as
 *  sections for Project settings' `DialogBody`. */
export function ConfigureForm({
  value,
  onChange,
  showName = true,
  baseRefPlaceholder = 'origin/HEAD',
}: ConfigureFormProps) {
  const set = <K extends keyof ConfigureValues>(key: K, v: ConfigureValues[K]) =>
    onChange({ ...value, [key]: v });
  const controlSupported = useControlInfo()?.supported ?? false;
  const nameId = useId();
  const baseId = useId();

  return (
    <>
      {showName && (
        <FormSection>
          <SettingRow
            label="Name"
            htmlFor={nameId}
            control={
              <Input
                id={nameId}
                className="w-56"
                value={value.name}
                onChange={(e) => set('name', e.target.value)}
              />
            }
          />
        </FormSection>
      )}

      <FormSection title="New tasks" hint="Prefilled into each new task; change them there.">
        <SettingRow
          label="Base branch"
          htmlFor={baseId}
          control={
            <Input
              id={baseId}
              className="w-56"
              value={value.baseRef}
              onChange={(e) => set('baseRef', e.target.value)}
              placeholder={baseRefPlaceholder}
            />
          }
        />
        <PermissionModePicker
          value={value.permissionMode}
          onChange={(mode) => set('permissionMode', mode)}
        />
        <SwitchField
          label="A worktree per task"
          hint="Each task gets its own git worktree and branch."
          checked={value.useWorktree}
          onCheckedChange={(v) => set('useWorktree', v)}
        />
        {controlSupported && (
          <SwitchField
            label="Dash access"
            hint="The task's agent can use Dash: its ports and services, tasks of its own, and PR review drafts. Adds the dash and dash-review skills to the checkout (in .claude/skills, kept out of git)."
            checked={value.dashAccess}
            onCheckedChange={(v) => set('dashAccess', v)}
          />
        )}
        <div className="py-1">
          <Expandable
            label="Context prompt"
            hint="optional"
            defaultOpen={!!value.contextPrompt.trim()}
          >
            <Textarea
              aria-label="Context prompt"
              value={value.contextPrompt}
              onChange={(e) => set('contextPrompt', e.target.value)}
              rows={3}
              placeholder="Conventions and links put before each new task's context."
              className="resize-none"
            />
          </Expandable>
        </div>
      </FormSection>

      <FormSection title="Sessions">
        <Field label="Append to system prompt" hint={APPEND_HINT} trailing="optional">
          <Textarea
            value={value.appendSystemPrompt}
            onChange={(e) => set('appendSystemPrompt', e.target.value)}
            rows={3}
            placeholder="Rules every task's agent follows, after Claude Code's own."
            className="resize-none"
          />
        </Field>
      </FormSection>
    </>
  );
}
