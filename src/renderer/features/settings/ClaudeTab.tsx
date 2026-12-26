import React from 'react';
import { AlertCircle } from 'lucide-react';
import type { ClaudeCliInfo } from '@shared/claude';
import { useResource } from '@renderer/platform';
import { AccountsSection } from './AccountsSection';
import { claudeAttribution } from './resources';
import { useSettings } from '@renderer/state/settings';
import { claudeCli } from '@renderer/state/runtime';
import { selectActiveProject, useProjects } from '@renderer/state/projects';
import {
  DefaultEffortPicker,
  ModelPicker,
  PermissionModePicker,
} from '@renderer/features/tasks/views';
import { Code, Notice, Textarea, TextLink } from '@renderer/ui/primitives';
import { EnvVarList, Field, FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { Segmented } from '@renderer/ui/components';

const DASH_DEFAULT_ATTRIBUTION =
  '\n\nCo-Authored-By: Claude <noreply@anthropic.com> via Dash <dash@syv.ai>';

const PRODUCT_SUFFIX = '(Claude Code)';

/** `claude --version` says "2.1.332 (Claude Code)"; the number alone. */
function cliVersion(info: ClaudeCliInfo): string | null {
  if (info.version === null) return null;
  const version = info.version.trimEnd();
  return version.endsWith(PRODUCT_SUFFIX)
    ? version.slice(0, -PRODUCT_SUFFIX.length).trimEnd()
    : info.version;
}

export function ClaudeTab() {
  const claudeInfo = useResource(claudeCli, 'cli').data ?? null;
  // Whose Claude Code settings name the default commit trailer.
  const activeProjectPath = useProjects((s) => selectActiveProject(s)?.path);

  const showConversation = useSettings((s) => s.showConversation);
  const setShowConversation = useSettings((s) => s.setShowConversation);

  return (
    <>
      <FormSection>
        <CliStatus info={claudeInfo} />
      </FormSection>

      <AccountsSection />

      <TaskDefaults />

      <FormSection title="Conversation">
        <SwitchField
          label="Show sessions as conversations"
          hint="An early look at Claude Code in Dash's own interface, in place of its terminal. A running session changes over between turns. Needs Claude Code 2.1.348 or later."
          checked={showConversation}
          onCheckedChange={setShowConversation}
        />
      </FormSection>

      <CommitsSection activeProjectPath={activeProjectPath} />

      <EnvironmentSection />
    </>
  );
}

/** What a task runs on until it says otherwise: a new one opens on the model
 *  and permission mode; every one left on Default follows the effort. */
function TaskDefaults() {
  const model = useSettings((s) => s.newTaskModel);
  const setModel = useSettings((s) => s.setNewTaskModel);
  const mode = useSettings((s) => s.newTaskPermissionMode);
  const setMode = useSettings((s) => s.setNewTaskPermissionMode);
  const effort = useSettings((s) => s.effortLevel);
  const setEffort = useSettings((s) => s.setEffortLevel);

  return (
    <FormSection
      title="Task defaults"
      hint={{
        title: 'Until a task has its own',
        body: "New task opens on this model and permission mode; a project's own permission mode (Project settings → New tasks) comes first. The effort is for every task left on Default, those you already have too, from their next start. Change one task's in New task, or later in Task settings (its … menu).",
      }}
    >
      <ModelPicker value={model} onChange={setModel} />
      <PermissionModePicker value={mode} onChange={setMode} />
      <DefaultEffortPicker value={effort} onChange={setEffort} />
    </FormSection>
  );
}

/** The trailer on commits Claude makes: Claude Code's own (its `attribution`
 *  setting for the project), or one of yours. */
function CommitsSection({ activeProjectPath }: { activeProjectPath?: string }) {
  const attribution = useSettings((s) => s.commitAttribution);
  const setAttribution = useSettings((s) => s.setCommitAttribution);
  // Not the previous project's while this one's loads (race #68): the
  // hint names it, and Custom starts from it.
  const claudeDefault = useResource(claudeAttribution, activeProjectPath ?? '').data ?? null;
  const isDefault = attribution === undefined;

  return (
    <FormSection title="Commits">
      <SettingRow
        label="Commit trailer"
        hint={
          isDefault
            ? `Added to commits Claude makes for you. Default uses Claude Code’s own: ${(claudeDefault ?? DASH_DEFAULT_ATTRIBUTION).trim()}`
            : 'Added to commits Claude makes for you. Clear it for none. A running session uses a change from its next restart.'
        }
        control={
          <Segmented
            aria-label="Commit trailer"
            fullWidth={false}
            size="sm"
            value={isDefault ? 'default' : 'custom'}
            options={[
              { value: 'default', label: 'Default' },
              { value: 'custom', label: 'Custom' },
            ]}
            onChange={(v) =>
              setAttribution(
                v === 'default'
                  ? undefined
                  : (attribution ?? claudeDefault ?? DASH_DEFAULT_ATTRIBUTION),
              )
            }
          />
        }
      >
        {!isDefault && (
          <Textarea
            aria-label="Custom commit trailer"
            value={attribution}
            onChange={(e) => setAttribution(e.target.value)}
            placeholder="No trailer"
            rows={3}
            className="resize-none"
          />
        )}
      </SettingRow>
    </FormSection>
  );
}

/** Which Claude Code Dash found, and what to do when it's missing or old. */
function CliStatus({ info }: { info: ClaudeCliInfo | null }) {
  const installed = !!info?.installed;
  return (
    <SettingRow
      label="Claude Code"
      hint={installed ? (info?.path ?? undefined) : undefined}
      control={
        <span className="type-body tabular-nums">
          {!info ? 'Looking…' : installed ? cliVersion(info) : 'Not found'}
        </span>
      }
    >
      {info && !info.installed && (
        <Notice icon={<AlertCircle size={14} strokeWidth={1.8} />}>
          Install it with <Code>npm install -g @anthropic-ai/claude-code</Code>
        </Notice>
      )}
      {info?.installed && !info.supported && (
        <Notice icon={<AlertCircle size={14} strokeWidth={1.8} />}>
          Dash needs {info.minVersion} or newer. Run <Code>claude update</Code>
        </Notice>
      )}
    </SettingRow>
  );
}

/** What every session's environment holds: the shell's variables or a minimal
 *  set, then the person's own over them. */
function EnvironmentSection() {
  const syncShellEnv = useSettings((s) => s.syncShellEnv);
  const setSyncShellEnv = useSettings((s) => s.setSyncShellEnv);
  const vars = useSettings((s) => s.customClaudeEnvVars);
  const setVars = useSettings((s) => s.setCustomClaudeEnvVars);

  return (
    <FormSection
      title="Environment"
      action={<TextLink href="https://code.claude.com/docs/en/env-vars">Reference</TextLink>}
    >
      <SwitchField
        label="Inherit shell environment"
        hint={
          syncShellEnv
            ? 'Claude gets every variable Dash has; the ones below override them.'
            : 'Claude gets a minimal environment plus the variables below.'
        }
        checked={syncShellEnv}
        onCheckedChange={setSyncShellEnv}
      />
      <Field
        group
        label="Environment variables"
        hint="Passed to every task's session when it starts. A task adds its own in Task settings › Advanced."
      >
        <EnvVarList value={vars} onChange={setVars} />
      </Field>
    </FormSection>
  );
}
