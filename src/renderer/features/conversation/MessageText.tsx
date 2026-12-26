import { useContext, type ReactNode } from 'react';
import { FileLink, FolderContext } from './FileLink';
import { LinkedText } from './LinkedText';
import { useNamed } from './useNamed';

/** A message as it was written: the commands and files it names in their own ink, its files as links. */
export function MessageText({ taskId, text }: { taskId: string; text: string }) {
  const cwd = useContext(FolderContext);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const named of useNamed(taskId, cwd, text)) {
    const { start, end } = named;
    const written = text.slice(start, end);
    if (start > at) parts.push(<LinkedText key={at} text={text.slice(at, start)} />);
    parts.push(
      <span key={start} className="text-named">
        {named.kind === 'path' ? (
          <FileLink filePath={named.path} line={named.line} inkAt="mention">
            {written}
          </FileLink>
        ) : (
          written
        )}
      </span>,
    );
    at = end;
  }
  return (
    <>
      {parts}
      <LinkedText key={at} text={text.slice(at)} />
    </>
  );
}
