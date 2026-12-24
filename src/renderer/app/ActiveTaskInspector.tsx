import { RightInspector } from '@renderer/features/inspector/views';
import { showEditor, useEditors } from '@renderer/features/editor';
import { openTaskSettings } from '@renderer/features/tasks';
import { useIsDark, useResolvedTerminalTheme } from '@renderer/features/settings';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { layout, useLayout } from './layout/layoutStore';

/** The active task's sidebar; it reads the task itself, so the shell doesn't render on its updates. */
export function ActiveTaskInspector({ railed }: { railed: boolean }) {
  const task = useProjects(selectActiveTask);
  // Each task's editor lives in its sidebar (expanded while shown, kept out
  // of sight while narrow), Claude's own folders for the task included.
  const editor = useEditors((s) => (task ? s.byCwd[task.path] : undefined));
  const expanded = useLayout((s) => s.expanded);
  const motion = useLayout((s) => s.motion);
  const plannedListPct = useLayout((s) => s.motion?.listPct ?? s.landedListPct);
  const isDark = useIsDark();
  // So the editor's Monaco view matches the terminal.
  const terminalTheme = useResolvedTerminalTheme();
  if (!task) return null;
  const { refs, actions } = layout;

  return (
    <RightInspector
      task={task}
      diff={editor?.target ?? null}
      expanded={expanded}
      motion={motion}
      plannedListPct={plannedListPct}
      onPlannedListOver={actions.releaseLandedList}
      terminalTheme={terminalTheme}
      isDark={isDark}
      onViewDiff={(filePath, staged) => {
        // Pin the working view, so a clicked file shows its working diff rather
        // than the editor's last (possibly commit/branch) view.
        useEditors.getState().open({
          cwd: task.path,
          filePath,
          initialView: { kind: 'working', ref: staged ? 'index' : 'HEAD' },
          as: 'change',
        });
      }}
      onOpenEditor={() => showEditor(task)}
      onNarrow={actions.narrowEditor}
      onCloseDiff={() => actions.closeEditor(task.path)}
      shellDrawerRef={refs.shellDrawerPanel}
      onTaskSettings={() => openTaskSettings(task.id)}
      onTabsMinWidth={actions.setInspectorTabsPx}
      railed={railed}
      onShow={actions.showInspectorNarrow}
    />
  );
}
