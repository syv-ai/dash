import type { Artifact } from '@shared/conversation/artifact';
import { useArtifactTitle } from './store';

/** An artifact by its title, looked up where its conversation doesn't say it. */
export function ArtifactName({
  taskId,
  artifact,
}: {
  taskId: string;
  artifact: Pick<Artifact, 'url' | 'title'>;
}) {
  return useArtifactTitle(taskId, artifact);
}
