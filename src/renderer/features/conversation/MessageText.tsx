import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Markdown, type MarkdownParts } from '@renderer/ui/blocks';
import { FileLink, FolderContext } from './FileLink';
import { LINKED, LinkedText } from './LinkedText';
import { useNamed } from './useNamed';

const MessageContext = createContext({ taskId: '', message: '' });

/** A stretch of a message: the commands and files it names in their own ink, its files as links. */
function NamedText({ text }: { text: string }) {
  const { taskId, message } = useContext(MessageContext);
  const cwd = useContext(FolderContext);
  // Claude Code takes a command only where the message opens with it.
  const isOpening = message.startsWith(text);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const named of useNamed(taskId, cwd, text)) {
    if (named.kind === 'command' && !isOpening) continue;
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

const NAMED: MarkdownParts = { ...LINKED, Text: NamedText };

/** A message the person sent, with the Markdown they typed in it drawn. */
export function MessageText({ taskId, text }: { taskId: string; text: string }) {
  const context = useMemo(() => ({ taskId, message: text }), [taskId, text]);
  return (
    <MessageContext value={context}>
      <Markdown text={text} size="prose" parts={NAMED} isTyped />
    </MessageContext>
  );
}
