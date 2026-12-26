import React from 'react';
import { AddDirsField, ExtraArgsField, SidebarTabRows } from '@renderer/features/tasks/views';
import { useSettings } from '@renderer/state/settings';
import { withTabChoice } from '@shared/sidebarTabs';
import { MIN_AUTO_COMPACT_WINDOW, parseAutoCompactWindow } from '@shared/workspaceConfig';
import { Field, FormSection, NoteLine } from '@renderer/ui/blocks';
import { Input, Notice } from '@renderer/ui/primitives';
import type { LocalValues } from './configureValues';

const COMPACT_HINT =
  'How full the context gets, in tokens, before Claude Code compacts, in every task of this project: 200000, 500k or 1M, up to the model’s own window. It wins over your own Claude Code settings, /autocompact and CLAUDE_CODE_AUTO_COMPACT_WINDOW included; only your organization’s settings and --autocompact in a task’s Extra arguments win over it. A session takes a change the next time it starts.';

/**
 * A project's personal settings: its compact window, sidebar tabs and new-task defaults, kept in `.dash/config.local.json`
 * (out of git), as a section for Project settings. Only this file may set
 * them: a shared config.json value is ignored, and `ignored` names it.
 */
export function LocalDefaultsForm({
  value,
  onChange,
  ignored,
  children,
}: {
  value: LocalValues;
  onChange: (next: LocalValues) => void;
  /** Local-only keys config.json sets anyway (`taskDefaults.extraArgs`). */
  ignored: string[];
  /** Personal settings kept elsewhere, ahead of the file's. */
  children?: React.ReactNode;
}) {
  const appTabs = useSettings((s) => s.taskSidebarTabs);
  const compactOk = parseAutoCompactWindow(value.autoCompactWindow).ok;
  return (
    <FormSection
      title="Just for you"
      hint="Kept in .dash/config.local.json, which Dash keeps out of git. Only this file can set these, so a cloned repository can't put flags into your sessions."
    >
      {children}
      <AddDirsField
        value={value.addDirs}
        onChange={(addDirs) => onChange({ ...value, addDirs })}
        hint="Prefilled into each new task's Folders: more folders Claude may read and edit (claude --add-dir), each a full path on this machine."
      />
      <ExtraArgsField
        value={value.extraArgs}
        onChange={(extraArgs) => onChange({ ...value, extraArgs })}
        hint="Prefilled into each new task's Extra arguments: your own claude flags, after Dash's. Quote like a shell; nothing is expanded. Flags Dash sets itself are refused."
      />
      <Field
        label="Auto-compact window"
        hint={COMPACT_HINT}
        trailing="optional"
        note={
          !compactOk && (
            <NoteLine tone="fail">
              A token count of {MIN_AUTO_COMPACT_WINDOW.toLocaleString('en-US')} or more, like
              200000, 500k or 1M.
            </NoteLine>
          )
        }
      >
        <Input
          value={value.autoCompactWindow}
          aria-invalid={!compactOk}
          spellCheck={false}
          placeholder="Claude Code's own setting"
          onChange={(e) => onChange({ ...value, autoCompactWindow: e.target.value })}
        />
      </Field>
      <Field
        group
        label="Task sidebar tabs"
        hint="Which tabs the sidebar of this project's tasks shows, Files always among them. A task's Details can choose otherwise."
      >
        <SidebarTabRows
          value={value.sidebarTabs}
          inherits={{ app: appTabs }}
          onPick={(tab, choice) =>
            onChange({ ...value, sidebarTabs: withTabChoice(value.sidebarTabs, tab, choice) })
          }
        />
      </Field>
      {ignored.length > 0 && (
        <Notice>
          .dash/config.json sets {ignored.join(', ')}, which Dash ignores: only config.local.json
          can.
        </Notice>
      )}
    </FormSection>
  );
}
