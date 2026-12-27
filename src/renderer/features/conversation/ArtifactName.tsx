import type { Artifact } from '@shared/conversation/artifact';
import { useArtifactTitle } from './store';

/** An artifact by its title, looked up where its conversation doesn't say it. */
export function ArtifactName({ taskId, artifact }: { taskId: string; artifact: Artifact }) {
  return useArtifactTitle(taskId, artifact);
}
