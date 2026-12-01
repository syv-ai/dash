import type { Task } from '@shared/types';
import { TaskSettingsModal } from '@renderer/features/tasks/views';
import { changeSessionSetting } from '@renderer/features/tasks/browser';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The task settings dialog, on `taskSettingsTarget` (`openTaskSettings`). */
export function TaskSettingsHost() {
  const task = useUi((s) => s.taskSettingsTarget);
  const setTarget = useUi((s) => s.setTaskSettingsTarget);
  if (!task) return null;

  // A saved task replaces the target, unless the dialog has moved on to another.
  const keep = (updated: Task | null) => {
    if (updated) setTarget((prev) => (prev?.id === updated.id ? updated : prev));
  };

  return (
    <TaskSettingsModal
      task={task}
      onClose={() => setTarget(null)}
      onRename={(id, name) => {
        if (task.id !== id) return;
        void useProjects.getState().updateTask(task, { name }).then(keep);
      }}
      onSessionSettingChange={(change) => {
        void changeSessionSetting(task, change).then(keep);
      }}
    />
  );
}
