import { AdoSetupModal } from '@renderer/features/projects/views';
import { useUi } from '@renderer/state/ui';

/** The Azure DevOps setup dialog, while one is offered (`offerAdoSetup`). */
export function AdoSetupHost() {
  const setup = useUi((s) => s.adoSetup);
  const setSetup = useUi((s) => s.setAdoSetup);
  if (!setup) return null;
  return (
    <AdoSetupModal
      projectId={setup.projectId}
      organizationUrl={setup.organizationUrl}
      project={setup.project}
      onClose={() => setSetup(null)}
    />
  );
}
