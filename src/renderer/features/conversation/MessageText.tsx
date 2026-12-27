import { useContext, useMemo, type ReactNode } from 'react';
import { Markdown } from '@renderer/ui/blocks';
import { codeIn } from './codeIn';
import { FileLink, FolderContext } from './FileLink';
import { LinkedCode, LinkedText } from './LinkedText';
import { useNamed } from './useNamed';

/** A stretch of a message drawn in its own way, not as plain words. */
interface Drawn {
  start: number;
  end: number;
  node: ReactNode;
}

/** A message as it was written, but for the code marked in it: the commands and files it names in their own ink, its files as links. */
export function MessageText({ taskId, text }: { taskId: string; text: string }) {
  const cwd = useContext(FolderContext);
  const code = useMemo(() => codeIn(text), [text]);
  const names = useNamed(taskId, cwd, text).filter(
    ({ start, end }) => !code.some((stretch) => start < stretch.end && stretch.start < end),
  );
  const drawn: Drawn[] = [
    ...names.map((named) => {
      const { start, end } = named;
      const written = text.slice(start, end);
      const node = (
        <span className="text-named">
          {named.kind === 'path' ? (
            <FileLink filePath={named.path} line={named.line} inkAt="mention">
              {written}
            </FileLink>
          ) : (
            written
          )}
        </span>
      );
      return { start, end, node };
    }),
    ...code.flatMap(({ start, end, inline }) =>
      inline === null ? [] : [{ start, end, node: <LinkedCode text={inline} /> }],
    ),
  ].sort((a, b) => a.start - b.start);

  const pieces: ReactNode[] = [];
  const say = (from: number, to: number) => {
    // The line breaks around a block are its own: the space there is the flow's.
    let [start, end] = [from, to];
    while (start < end && text[start] === '\n') start++;
    while (end > start && text[end - 1] === '\n') end--;
    if (!text.slice(start, end).trim()) return;
    pieces.push(
      <p key={from} className="whitespace-pre-wrap">
        <Words text={text} start={start} end={end} drawn={drawn} />
      </p>,
    );
  };
  let at = 0;
  for (const { start, end, inline } of code) {
    if (inline !== null) continue;
    say(at, start);
    pieces.push(
      <div key={start} className="markdown-apart">
        <Markdown text={text.slice(start, end)} size="prose" />
      </div>,
    );
    at = end;
  }
  say(at, text.length);
  return <div className="markdown-flow min-w-0 wrap-anywhere">{pieces}</div>;
}

/** The words of `text` from `start` to `end`, what is `drawn` in them in its place. */
function Words({
  text,
  start,
  end,
  drawn,
}: {
  text: string;
  start: number;
  end: number;
  drawn: readonly Drawn[];
}) {
  const parts: ReactNode[] = [];
  let at = start;
  for (const one of drawn) {
    if (one.start < start || one.end > end) continue;
    if (one.start > at) parts.push(<LinkedText key={at} text={text.slice(at, one.start)} />);
    parts.push(<span key={`${one.start} drawn`}>{one.node}</span>);
    at = one.end;
  }
  return (
    <>
      {parts}
      <LinkedText key={at} text={text.slice(at, end)} />
    </>
  );
}
