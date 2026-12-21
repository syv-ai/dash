import React from 'react';
import type { Task } from '@shared/types';
import { DEFAULT_ORCHESTRATOR_PROMPT } from '@shared/orchestrator';
import { validateExtraArgs } from '@shared/extraArgs';
import { shellQuote } from '@shared/shellQuote';
import { confirm, useResource, useSettled } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { Field, SwitchField } from '@renderer/ui/blocks';
import { Button, Textarea } from '@renderer/ui/primitives';
import { useDraft } from '@renderer/ui/hooks';
import { ModelPicker } from './ModelPicker';
import { PermissionModePicker } from './PermissionModePicker';
import { ExtraArgsField } from './ExtraArgsField';
import { applySessionSetting } from './applySessionSetting';
import { activityOf, hasSession, restartNow } from './restartSession';
import { sessionModeNote, sessionModelNote } from './sessionSettingPlan';
import { taskInvocation, useBypassAvailability } from './resources';
import { useTaskModelName } from './modelName';

const PROMPT_HINT =
  "Added to the end of Claude Code's system prompt in the orchestrator's session (claude --append-system-prompt). Clear it for none. A resumed conversation keeps the prompt it was first sent with, so a change reaches it only after its next compaction (/compact).";

const EXTRA_ARGS_HINT =
  "Your own claude flags for the orchestrator's session, after Dash's (e.g. --chrome). Quote like a shell; nothing is expanded. Flags Dash sets itself, like its name, settings file, permissions and model, are refused and point to their place.";

const KEEP_AWAKE_HINT =
  'On, its session is never put to sleep for resting. Off, Settings → Performance → Sleep idle sessions puts it to sleep as it does a task.';

/** How long the role prompt and extra arguments hold still before the command is read again. */
const PREVIEW_SETTLE_MS = 300;

const RESTART_FOR_PROMPT = {
  title: 'Restart with this role prompt?',
  message:
    'Changing it restarts the session, which resumes the same conversation. That conversation keeps the prompt it started with until its next compaction (/compact).',
  confirmLabel: 'Restart session',
};

/** A word as a shell reads it: bare when it has nothing a shell would act on. */
const shellWord = (word: string) => (/^[\w./=:@%+,-]+$/.test(word) ? word : shellQuote(word));

/**
 * Save the role prompt (null: Dash's own); a session holding the old one asks
 * first and restarts, as a task's settings do (applySessionSetting).
 */
async function applyRolePrompt(task: Task, to: string | null): Promise<void> {
  const restart = hasSession(task, activityOf(task.id));
  if (restart && !(await confirm(RESTART_FOR_PROMPT))) return;
  useSettings.getState().setOrchestratorPrompt(to);
  if (restart) restartNow(task.id);
}

/**
 * Settings' fields for Dash's orchestrator: the task settings Task settings
 * edits, saved and applied the same way, then its role prompt, whether it may
 * be auto-slept, and the command they make.
 */
export function OrchestratorSettings({ task }: { task: Task }) {
  const bypass = useBypassAvailability(task.path);
  const sessionMode = useRuntime((s) => s.taskActivity[task.id]?.permissionMode);
  const liveModel = useTaskModelName(task);
  const setProtected = useProjects((s) => s.setProtected);

  const savedPrompt = useSettings((s) => s.orchestratorPrompt);
  const prompt = savedPrompt ?? DEFAULT_ORCHESTRATOR_PROMPT;
  const [promptDraft, setPromptDraft] = useDraft(prompt);
  const [extraArgs, setExtraArgs] = useDraft(task.extraArgs, (args) => args ?? '');
  const promptEdited = promptDraft !== prompt;

  const settledArgs = useSettled(extraArgs, PREVIEW_SETTLE_MS);
  const settledPrompt = useSettled(promptDraft, PREVIEW_SETTLE_MS);
  const effortLevel = useSettings((s) => s.effortLevel);
  const invocation = useResource(
    taskInvocation,
    {
      taskId: task.id,
      // A line that can't be passed shows the saved one: its field says why.
      extraArgs: validateExtraArgs(settledArgs).ok ? settledArgs.trim() || null : task.extraArgs,
      appendSystemPrompt: settledPrompt,
      saved: JSON.stringify([
        task.name,
        task.model,
        task.permissionMode,
        task.effort,
        task.agent,
        task.addDirs,
        task.sessionId,
        effortLevel,
      ]),
    },
    { keepPrevious: true },
  ).data;

  return (
    <>
      <ModelPicker
        value={task.model}
        onChange={(to) => void applySessionSetting(task, { setting: 'model', to })}
        helperText={sessionModelNote(task.model, liveModel)}
      />
      <PermissionModePicker
        value={task.permissionMode}
        onChange={(to) => void applySessionSetting(task, { setting: 'permissionMode', to })}
        helperText={sessionModeNote(task.permissionMode, sessionMode)}
        bypass={bypass}
      />
      <SwitchField
        label="Keep awake"
        hint={KEEP_AWAKE_HINT}
        checked={task.protected}
        onCheckedChange={(to) => void setProtected(task, to)}
      />
      <Field label="Role prompt" hint={PROMPT_HINT}>
        {(control) => (
          <>
            <Textarea
              {...control}
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              rows={8}
              placeholder="No role prompt"
            />
            <span className="flex justify-end gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={savedPrompt === null && !promptEdited}
                onClick={() => {
                  setPromptDraft(DEFAULT_ORCHESTRATOR_PROMPT);
                  if (savedPrompt !== null) void applyRolePrompt(task, null);
                }}
              >
                Reset to default
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!promptEdited}
                onClick={() =>
                  void applyRolePrompt(
                    task,
                    promptDraft === DEFAULT_ORCHESTRATOR_PROMPT ? null : promptDraft,
                  )
                }
              >
                Save
              </Button>
            </span>
          </>
        )}
      </Field>
      <ExtraArgsField
        value={extraArgs}
        onChange={setExtraArgs}
        hint={EXTRA_ARGS_HINT}
        onCommit={(to) =>
          void applySessionSetting(task, { setting: 'extraArgs', to: to.trim() || null })
        }
      />
      <Field
        group
        label="Command"
        hint="What Dash runs to start the orchestrator's session, as the fields above make it. A change takes effect when the session next starts."
      >
        <code className="type-caption block rounded-md bg-well px-2.5 py-1.5 font-mono break-all whitespace-pre-wrap select-all">
          {invocation?.map(shellWord).join(' ') ?? ''}
        </code>
      </Field>
    </>
  );
}
