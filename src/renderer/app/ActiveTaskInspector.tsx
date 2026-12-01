import { useMemo } from 'react';
import { RightInspector } from '@renderer/features/inspector/views';
import { useEditors } from '@renderer/features/editor';
import { useIsDark } from '@renderer/features/settings';
import { openTaskSettings } from '@renderer/features/tasks';
import { resolveTheme } from '@renderer/features/terminal';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { layout, useLayout } from './layout/layoutStore';

/** The active task's sidebar; it reads the task itself, so the shell doesn't render on its updates. */
export function ActiveTaskInspector({ railed }: { railed: boolean }) {
  const task = useProjects(selectActiveTask);
  // Each task's editor lives in its sidebar (expanded while shown, kept out
  // of sight while narrow), Claude's own folders for the task included (A10).
  const editor = useEditors((s) => (task ? s.byCwd[task.path] : undefined));
  const expanded = useLayout((s) => s.expanded);
  const motion = useLayout((s) => s.motion);
  const isDark = useIsDark();
  const terminalTheme = useSettings((s) => s.terminalTheme);
  // So the editor's Monaco view matches the terminal.
  const resolvedTerminalTheme = useMemo(
    () => resolveTheme(terminalTheme, isDark),
    [terminalTheme, isDark],
  );
  if (!task) return null;
  const { refs, actions } = layout;

  return (
    <RightInspector
      task={task}
      diff={editor?.target ?? null}
      expanded={expanded}
      motion={motion}
      terminalTheme={resolvedTerminalTheme}
      isDark={isDark}
      onViewDiff={(filePath, staged) => {
        // Pin the working view, so a clicked file shows its working diff rather
        // than the editor's last (possibly commit/branch) view.
        useEditors.getState().open({
          cwd: task.path,
          filePath,
          initialView: { kind: 'working', ref: staged ? 'index' : 'HEAD' },
        });
      }}
      onOpenEditor={() => {
        useEditors.getState().open({ cwd: task.path, filePath: '' });
      }}
      onNarrow={actions.narrowEditor}
      onCloseDiff={() => actions.closeEditor(task.path)}
      shellDrawerRef={refs.shellDrawerPanel}
      onTuiActiveChange={actions.tuiPanelActive}
      onTaskSettings={() => openTaskSettings(task.id)}
      onTabsMinWidth={actions.setInspectorTabsPx}
      railed={railed}
      onShow={actions.showInspectorNarrow}
    />
  );
}
