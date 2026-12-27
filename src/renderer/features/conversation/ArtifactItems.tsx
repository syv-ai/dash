import { Copy, ExternalLink, Unlink } from 'lucide-react';
import type { Artifact } from '@shared/conversation/artifact';
import { copyText, openLink } from '@renderer/platform';
import { DropdownMenuItem } from '@renderer/ui/primitives';
import { detachArtifact } from './store';

/** What can be done with an artifact of the conversation, in its menu. */
export function ArtifactItems({
  taskId,
  artifact: { url },
}: {
  taskId: string;
  artifact: Artifact;
}) {
  return (
    <>
      <DropdownMenuItem onSelect={() => void openLink(url)}>
        <ExternalLink size={13} strokeWidth={1.8} />
        Open in browser
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copyText(url, 'link')}>
        <Copy size={13} strokeWidth={1.8} />
        Copy link
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void detachArtifact(taskId, url)}>
        <Unlink size={13} strokeWidth={1.8} />
        Detach from conversation
      </DropdownMenuItem>
    </>
  );
}
