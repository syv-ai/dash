import { useMemo } from 'react';
import { replyParts } from '@shared/conversation/widgets';
import { CodeBlock, Markdown } from '@renderer/ui/blocks';
import { Marker, MarkerContent } from '@renderer/ui/primitives';
import { LINKED } from './LinkedText';
import { Widget } from './Widget';

interface ReplyTextProps {
  taskId: string;
  text: string;
  /** Claude is still writing it. */
  isGrowing?: boolean;
}

/** Claude's reply: Markdown, and the widgets in it running where they stand. */
export function ReplyText({ taskId, text, isGrowing = false }: ReplyTextProps) {
  const parts = useMemo(() => replyParts(text), [text]);
  return (
    <div className="markdown-flow">
      {/* By place: a part keeps its own while the reply grows after it. */}
      {parts.map((part, i) => {
        if (part.kind === 'text') {
          const isEnd = isGrowing && i === parts.length - 1;
          return <Markdown key={i} text={part.raw} size="prose" isGrowing={isEnd} parts={LINKED} />;
        }
        return (
          <div key={i} className="markdown-apart">
            {part.isWhole ? (
              <Widget taskId={taskId} html={part.html} />
            ) : isGrowing ? (
              <Marker>
                <MarkerContent isRunning>Writing a widget</MarkerContent>
              </Marker>
            ) : (
              <CodeBlock code={part.html} lang="html" size="prose" />
            )}
          </div>
        );
      })}
    </div>
  );
}
