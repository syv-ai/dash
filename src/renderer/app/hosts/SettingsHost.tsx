import { SettingsModal } from '@renderer/features/settings/views';
import { openWhatsNew } from '@renderer/features/notifications';
import { selectActiveProject, useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';

/** Settings while it is open (`openSettings`). */
export function SettingsHost() {
  const open = useUi((s) => s.showSettings);
  if (!open) return null;
  return <Settings />;
}

function Settings() {
  const activeProjectPath = useProjects((s) => selectActiveProject(s)?.path);
  const availableIDEs = useProjects((s) => s.availableIDEs);
  const close = useUi((s) => s.closeSettings);
  return (
    <SettingsModal
      activeProjectPath={activeProjectPath}
      availableIDEs={availableIDEs}
      onShowWhatsNew={openWhatsNew}
      onClose={close}
    />
  );
}
