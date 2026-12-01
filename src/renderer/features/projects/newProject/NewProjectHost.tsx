import { NewProjectDialog } from './NewProjectDialog';
import { finishProjectCreation } from '../dialogFlows';
import { useUi } from '@renderer/state/ui';

/** The new-project dialog while it is open. */
export function NewProjectHost() {
  const open = useUi((s) => s.showAddProjectModal);
  const setOpen = useUi((s) => s.setShowAddProjectModal);
  if (!open) return null;
  return (
    <NewProjectDialog
      onClose={() => setOpen(false)}
      onCreated={(projectId) => void finishProjectCreation(projectId)}
    />
  );
}
