import React, { useId, useState } from 'react';
import type { Task } from '@shared/types';
import { isOrchestratorTask } from '@shared/orchestrator';
import {
  Dialog,
  DialogBody,
  DialogHeader,
  FormSection,
  SettingRow,
  SwitchField,
} from '@renderer/ui/blocks';
import { Input } from '@renderer/ui/primitives';
import { Expandable } from '@renderer/ui/components';
import { useDraft } from '@renderer/ui/hooks';
import { PermissionModePicker } from './PermissionModePicker';
import { ModelPicker } from './ModelPicker';
import { ExtraArgsField } from './ExtraArgsField';
import { AddDirsField } from './AddDirsField';
import { EnvVarsField } from './EnvVarsField';
import { EffortPicker } from './EffortPicker';
import { useControlInfo } from '@renderer/features/control';
import { useRuntime } from '@renderer/state/runtime';
import { useProjects, PROTECTED_HINT } from '@renderer/state/projects';
import { useTaskBranch } from '@renderer/features/git';
import { useBypassAvailability } from './resources';
import {
  keepEnv,
  sessionModeNote,
  sessionModelNote,
  type SessionSettingChange,
} from './sessionSettingPlan';
import { useTaskModelName } from './modelName';

interface TaskSettingsModalProps {
  task: Task;
  onClose: () => void;
  onRename: (id: string, name: string) => void;
  /** Confirms and restarts a session itself (applySessionSetting). */
  onSessionSettingChange: (change: SessionSettingChange) => void;
}

export function TaskSettingsModal({
  task,
  onClose,
  onRename,
  onSessionSettingChange,
}: TaskSettingsModalProps) {
  const [name, setName] = useState(task.name);
  const liveModel = useTaskModelName(task);
  const nameId = useId();
  const branch = useTaskBranch(task);
  const controlSupported = useControlInfo()?.supported ?? false;
  const sessionMode = useRuntime((s) => s.taskActivity[task.id]?.permissionMode);
  // Dash's own task keeps Dash access whoever asks, and its protection is
  // Settings' switch for whether it may be auto-slept: neither shows here.
  const builtin = isOrchestratorTask(task);
  const session = builtin ? 'orchestrator' : 'task';
  const bypass = useBypassAvailability({ taskId: task.id });
  // A saved change (or one made elsewhere) replaces the draft.
  const [extraArgs, setExtraArgs] = useDraft(task.extraArgs, (args) => args ?? '');
  const [addDirs, setAddDirs] = useDraft(task.addDirs);
  const [env, setEnv] = useDraft(task.env, keepEnv);
  // Saved on its own (no restart), so the switch follows the save, not the
  // task it was opened with.
  const [isProtected, setIsProtected] = useDraft(task.protected);
  async function handleProtected(to: boolean) {
    setIsProtected(to);
    const saved = await useProjects.getState().setProtected(task, to);
    setIsProtected(saved ? saved.protected : !to);
  }

  function handleSaveName() {
    const trimmed = name.trim();
    if (trimmed && trimmed !== task.name) {
      onRename(task.id, trimmed);
    }
  }

  return (
    <Dialog size="md" onClose={onClose}>
      <DialogHeader title="Task settings" description={branch} />
      <DialogBody>
        <FormSection>
          <SettingRow
            label="Name"
            htmlFor={nameId}
            control={
              <Input
                id={nameId}
                className="w-56"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={handleSaveName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveName();
                }}
              />
            }
          />
          <PermissionModePicker
            value={task.permissionMode}
            onChange={(to) => onSessionSettingChange({ setting: 'permissionMode', to })}
            helperText={sessionModeNote(task.permissionMode, sessionMode)}
            bypass={bypass}
          />
          <ModelPicker
            value={task.model}
            onChange={(to) => onSessionSettingChange({ setting: 'model', to })}
            helperText={sessionModelNote(task.model, liveModel)}
          />
          <EffortPicker
            value={task.effort}
            onChange={(to) => onSessionSettingChange({ setting: 'effort', to })}
            session={session}
          />
          {controlSupported && !builtin && (
            <SwitchField
              label="Dash access"
              hint="The agent can use Dash: its ports and services, tasks of its own, and PR review drafts. Adds the dash and dash-review skills to the checkout (in .claude/skills, kept out of git), which explain dashctl."
              checked={task.dashAccess}
              onCheckedChange={(to) => onSessionSettingChange({ setting: 'dashAccess', to })}
            />
          )}
          {!builtin && (
            <SwitchField
              label="Protected"
              hint={PROTECTED_HINT}
              checked={isProtected}
              onCheckedChange={(to) => void handleProtected(to)}
            />
          )}
          <SwitchField
            label="Deny instead of prompting"
            hint="For a session nobody watches: what would wait on a permission prompt is denied, Claude can't open a question, and it is told to continue on its assumptions. Needs Claude Code 2.1.319 or later."
            checked={task.denyInsteadOfPrompting}
            onCheckedChange={(to) =>
              onSessionSettingChange({ setting: 'denyInsteadOfPrompting', to })
            }
          />
        </FormSection>
        <FormSection>
          <Expandable
            label="Advanced"
            defaultOpen={
              !!task.extraArgs || task.addDirs.length > 0 || Object.keys(task.env).length > 0
            }
          >
            <AddDirsField
              value={addDirs}
              onChange={setAddDirs}
              saved={task.addDirs}
              onApply={(to) => onSessionSettingChange({ setting: 'addDirs', to })}
              session={session}
            />
            <EnvVarsField
              value={env}
              onChange={setEnv}
              saved={task.env}
              onApply={(to) => onSessionSettingChange({ setting: 'env', to })}
              session={session}
            />
            <ExtraArgsField
              value={extraArgs}
              onChange={setExtraArgs}
              session={session}
              onCommit={(to) =>
                onSessionSettingChange({ setting: 'extraArgs', to: to.trim() || null })
              }
            />
          </Expandable>
        </FormSection>
      </DialogBody>
    </Dialog>
  );
}
