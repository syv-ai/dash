import { ipc, type StoreModule } from '@renderer/platform';
import { commands, focus, type Command } from '@renderer/state/keyboard';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { useGit } from '@renderer/features/git';
import type { LayoutActions } from './layout/layoutStore';

/*
 * The shell's commands: its panels (the layout's, which hold their handles),
 * the terminal, and Escape's way back and its ladder over the app's overlays.
 */

/** What Escape closes now: the top-most thing open, or null with nothing to close. */
function backStep(layout: LayoutActions): (() => void) | null {
  const ui = useUi.getState();
  const git = useGit.getState();
  const projects = useProjects.getState();
  if (ui.remoteControlModalPtyId) return () => ui.setRemoteControlModalPtyId(null);
  if (ui.deleteTaskTarget) return () => ui.setDeleteTaskTarget(null);
  if (ui.deleteProjectTarget) return () => ui.setDeleteProjectTarget(null);
  // Narrow or collapsed, the sidebar keeps the editor out of sight; Escape
  // doesn't close what can't be seen.
  if (layout.editorShown()) {
    const task = selectActiveTask(projects);
    return () => {
      if (task) layout.closeEditor(task.path);
    };
  }
  if (git.showCommitGraph) return () => git.setShowCommitGraph(false);
  if (ui.showSettings) return () => ui.closeSettings();
  if (ui.showTaskModal && !projects.isCreatingTask) return () => ui.setShowTaskModal(false);
  if (ui.showAddProjectModal) return () => ui.setShowAddProjectModal(false);
  return null;
}

function shellCommands(layout: LayoutActions): readonly Command[] {
  return [
    {
      id: 'app.toggleSidebar',
      label: 'Toggle sidebar',
      category: 'Navigation',
      keys: { darwin: ['Meta+b'], other: ['Ctrl+Shift+b', 'Ctrl+b'] },
      run: () => layout.toggleSidebar(),
    },
    {
      id: 'task.toggleSidebar',
      label: 'Toggle task sidebar',
      category: 'Navigation',
      keys: { darwin: ['Meta+Alt+b'], other: ['Ctrl+Alt+b'] },
      run: () => layout.toggleInspector(),
    },
    // Back before close: out of what Enter opened, to where it was opened
    // from; only with nowhere to go back to does it close the top-most thing.
    {
      id: 'app.back',
      label: 'Back or close',
      category: 'Navigation',
      keys: { darwin: ['Escape'], other: ['Escape'] },
      enabled: () => focus.canGoBack() || backStep(layout) !== null,
      run: () => {
        if (!focus.back()) backStep(layout)?.();
      },
    },
    // Pressed in the terminal it went to, back where it came from, as Escape
    // is anywhere else (the terminal keeps Escape).
    {
      id: 'pane.terminal',
      label: 'Focus terminal, and back',
      category: 'Navigation',
      // By code with Shift: it turns ` into ~.
      keys: { darwin: ['Meta+`'], other: ['Ctrl+Shift+code:Backquote', 'Ctrl+`'] },
      run: () => focus.toggleTerminal(),
    },
    {
      id: 'terminal.toggleShell',
      label: 'Toggle shell',
      category: 'Navigation',
      keys: { darwin: ['Meta+j'], other: ['Ctrl+Alt+j', 'Ctrl+j'] },
      run: () => layout.toggleShellDrawer(),
    },
    {
      id: 'pane.shell',
      label: 'Focus shell',
      category: 'Navigation',
      enabled: () => useProjects.getState().activeTaskId !== null,
      run: () => {
        layout.showShellDrawer();
        // The drawer may still be opening: the landing waits for it.
        focus.land('drawer');
      },
    },
    {
      id: 'window.close',
      label: 'Close window',
      category: 'Window',
      keys: { darwin: ['Meta+Shift+w'], other: ['Ctrl+Shift+w'] },
      run: () => ipc().send('app:closeWindow'),
    },
  ];
}

/** The shell's commands. */
export const shellCommandsModule = (layout: LayoutActions): StoreModule => ({
  name: 'shellCommands',
  after: ['keyboard', 'projects', 'git'],
  init({ add }) {
    add(commands.register(shellCommands(layout)));
  },
});
