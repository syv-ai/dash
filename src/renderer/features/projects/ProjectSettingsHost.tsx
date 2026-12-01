import { ProjectSettingsModal } from './ProjectSettingsModal';
import { renameProject } from './actions';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** The project settings dialog, on `projectSettingsTarget` (`openProjectSettings`). */
export function ProjectSettingsHost() {
  const project = useUi((s) => s.projectSettingsTarget);
  const setTarget = useUi((s) => s.setProjectSettingsTarget);
  if (!project) return null;
  return (
    <ProjectSettingsModal
      project={project}
      onClose={() => setTarget(null)}
      onRename={(id, newName) => {
        const proj = useProjects.getState().projects.find((p) => p.id === id);
        if (!proj) return;
        void (async () => {
          if (!(await renameProject(proj, newName))) return;
          setTarget((prev) => (prev?.id === id ? { ...prev, name: newName } : prev));
        })();
      }}
    />
  );
}
