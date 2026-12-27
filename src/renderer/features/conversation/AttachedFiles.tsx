import { File, Image } from 'lucide-react';
import {
  Attachment,
  AttachmentAction,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from '@renderer/ui/primitives';
import type { AttachedFile } from './attachments';

const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;

/** The files that go with the message being written. */
export function AttachedFiles({
  files,
  onRemove,
}: {
  files: readonly AttachedFile[];
  onRemove: (path: string) => void;
}) {
  return (
    <AttachmentGroup aria-label="Attached files">
      {files.map(({ path }) => {
        const name = path.split(/[\\/]/).at(-1)!;
        const Icon = PICTURE.test(name) ? Image : File;
        return (
          <Attachment key={path}>
            <AttachmentMedia>
              <Icon size={14} strokeWidth={1.8} aria-hidden />
            </AttachmentMedia>
            <AttachmentTitle tooltip={path}>{name}</AttachmentTitle>
            <AttachmentAction title={`Remove ${name}`} onClick={() => onRemove(path)} />
          </Attachment>
        );
      })}
    </AttachmentGroup>
  );
}
