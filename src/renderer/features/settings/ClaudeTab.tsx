import React from 'react';
import { AlertCircle } from 'lucide-react';
import type { ClaudeCliInfo } from '@shared/claude';
import { shellQuote } from '@shared/shellQuote';
import { useControlInfo } from '@renderer/features/control';
import { useResource } from '@renderer/platform';
import { claudeAttribution } from './resources';
import { useSettings } from '@renderer/state/settings';
import { claudeCli } from '@renderer/state/runtime';
import { selectActiveProject, useProjects } from '@renderer/state/projects';
import {
  DefaultEffortPicker,
  ModelPicker,
  OrchestratorSettings,
  PermissionModePicker,
} from '@renderer/features/tasks/views';
import { Code, Notice, Textarea, TextLink } from '@renderer/ui/primitives';
import { CopyButton, EnvVarList, FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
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
  const syncShellEnv = useSettings((s) => s.syncShellEnv);
  const setSyncShellEnv = useSettings((s) => s.setSyncShellEnv);
  const stopSessionsOnQuit = useSettings((s) => s.stopSessionsOnQuit);
  const setStopSessionsOnQuit = useSettings((s) => s.setStopSessionsOnQuit);

  return (
    <>
      <FormSection>
        <CliStatus info={claudeInfo} />
      </FormSection>

      <NewTaskDefaults />

      <FormSection title="Sessions">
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
        <SwitchField
          label="Stop sessions on quit"
          hint={
            stopSessionsOnQuit
              ? 'Quitting Dash stops every task session. Opening a task resumes it from its transcript.'
              : 'Sessions keep running after Dash quits and are picked up on the next launch. Claude Code parks idle ones after about an hour.'
          }
          checked={stopSessionsOnQuit}
          onCheckedChange={setStopSessionsOnQuit}
        />
      </FormSection>

      <OrchestratorSection />

      <CommitsSection activeProjectPath={activeProjectPath} />

      <EnvVarsSection />

      <OrchestratorAccessSection />
    </>
  );
}

/** What a new task starts with: its model, permission mode and effort. Each
 *  task changes its own; a project's permission mode default comes first. */
function NewTaskDefaults() {
  const model = useSettings((s) => s.newTaskModel);
  const setModel = useSettings((s) => s.setNewTaskModel);
  const mode = useSettings((s) => s.newTaskPermissionMode);
  const setMode = useSettings((s) => s.setNewTaskPermissionMode);
  const effort = useSettings((s) => s.effortLevel);
  const setEffort = useSettings((s) => s.setEffortLevel);

  return (
    <FormSection
      title="New tasks"
      hint={{
        title: 'Where a task starts',
        body: "New task opens on these. A task changes its own in New task or later in Task settings (its … menu), and a project's own defaults (Project settings → New tasks) come before these.",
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

/**
 * Dash's orchestrator: on or off, and while there is one, how its session
 * runs. It works through the control API, so where that doesn't run there is
 * none, and the section says so.
 */
function OrchestratorSection() {
  const info = useControlInfo();
  const enabled = useSettings((s) => s.orchestratorEnabled);
  const setEnabled = useSettings((s) => s.setOrchestratorEnabled);
  const task = useProjects((s) => s.orchestrator?.task);
  if (!info) return null;

  return (
    <FormSection title="Orchestrator">
      {info.supported ? (
        <>
          <SwitchField
            label="Orchestrator"
            hint="A session of Dash's own at the foot of the sidebar that sees every project and task, and starts or steers tasks when you ask it to."
            checked={enabled}
            onCheckedChange={setEnabled}
          />
          {task && <OrchestratorSettings task={task} />}
        </>
      ) : (
        <p className="type-body">
          There is no orchestrator on Windows: it works through Dash&rsquo;s control API, which
          doesn&rsquo;t run there.
        </p>
      )}
    </FormSection>
  );
}

/** The orchestrator switch and, when on, where `dashctl` is, for a session
 *  outside Dash to run. Hidden where the control API doesn't run (win32). */
function OrchestratorAccessSection() {
  const enabled = useSettings((s) => s.orchestratorAccess);
  const setEnabled = useSettings((s) => s.setOrchestratorAccess);
  const info = useControlInfo();
  if (!info?.supported) return null;
  const command = shellQuote(info.dashctlPath);

  return (
    <FormSection title="Other agents">
      <SwitchField
        label="Let other agents control Dash"
        hint={
          <>
            A Claude Code session outside Dash can create and drive tasks with <Code>dashctl</Code>.
            Holi&rsquo;s Dash plugin finds it by itself; elsewhere, run it by this path.
          </>
        }
        checked={enabled}
        onCheckedChange={setEnabled}
      >
        {enabled && (
          <div className="flex h-7.5 items-center gap-1 rounded-md bg-well pr-0.5 pl-2.5">
            <code className="type-caption min-w-0 flex-1 truncate font-mono select-all">
              {command}
            </code>
            <CopyButton text={command} title="Copy path" />
          </div>
        )}
      </SwitchField>
    </FormSection>
  );
}

function EnvVarsSection() {
  const vars = useSettings((s) => s.customClaudeEnvVars);
  const setVars = useSettings((s) => s.setCustomClaudeEnvVars);
  return (
    <FormSection
      title="Environment variables"
      hint="Passed to every task's session when it starts. A task adds its own in Task settings › Advanced."
      action={<TextLink href="https://code.claude.com/docs/en/env-vars">Reference</TextLink>}
    >
      <EnvVarList value={vars} onChange={setVars} />
    </FormSection>
  );
}
