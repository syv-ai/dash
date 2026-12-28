import { createContext, useContext, type ReactNode } from 'react';
import { caughtAs } from '@shared/caught';
import { useResource } from '@renderer/platform';
import { TextLink, type InkLinkSite } from '@renderer/ui/primitives';
import { openTerminalFileLink } from '@renderer/features/terminal';
import { locatedFiles, type FilePlace } from './filePlaces';

/** The task's folder, which a conversation's paths are from. */
export const FolderContext = createContext('');

/** What names a file, as a link that opens it; as it is where there is no such file, or not yet known. */
export function FileLink({
  filePath,
  line,
  col,
  inkAt,
  children,
}: FilePlace & { inkAt?: InkLinkSite; children: ReactNode }) {
  const cwd = useContext(FolderContext);
  const { data } = useResource(locatedFiles, { cwd, filePath });
  if (data?.found !== 'file') return children;
  const open = () =>
    void openTerminalFileLink({ cwd }, filePath, line, col).catch(
      caughtAs('conversation.openFileLink', undefined),
    );
  return (
    <TextLink href={filePath} onClick={open} inkAt={inkAt}>
      {children}
    </TextLink>
  );
}
