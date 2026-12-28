import { useMemo } from 'react';
import type { CutText } from '@shared/conversation/transcript';
import { replyParts } from '@shared/conversation/widgets';
import { CodeBlock, Markdown } from '@renderer/ui/blocks';
import { Bubble, Marker, MarkerContent } from '@renderer/ui/primitives';
import { Cut } from './CallText';
import { LINKED } from './LinkedText';
import { Said } from './Said';
import { Widget } from './Widget';

interface ReplyProps {
  taskId: string;
  text: CutText;
  at: number | null;
  /** Claude is still writing it. */
  isGrowing?: boolean;
}

/** Claude's reply: its words as one message, and each widget in it as one of its own, running where it stands. */
export function Reply({ taskId, text, at, isGrowing = false }: ReplyProps) {
  const parts = useMemo(() => replyParts(text.text), [text.text]);
  const first = parts.findIndex(({ raw }) => raw.trim());
  return (
    // As far apart as rows are (`conversation-flow`).
    <div className="flex flex-col gap-5">
      {parts.map((part, i) => {
        if (!part.raw.trim()) return null;
        // By place: a part keeps its own while the reply grows after it.
        const said = { by: 'claude', at: i === first ? at : null, taskId, text: part.raw } as const;
        if (part.kind === 'widget' && part.isWhole) {
          return (
            <Said key={i} {...said} isFramed>
              <Widget taskId={taskId} html={part.html} />
            </Said>
          );
        }
        return (
          <Said key={i} {...said}>
            <Bubble variant="ghost">
              {part.kind === 'text' ? (
                <Markdown
                  text={part.raw}
                  size="prose"
                  isGrowing={isGrowing && i === parts.length - 1}
                  parts={LINKED}
                />
              ) : isGrowing ? (
                <Marker>
                  <MarkerContent isRunning>Writing a widget</MarkerContent>
                </Marker>
              ) : (
                <CodeBlock code={part.html} lang="html" size="prose" />
              )}
            </Bubble>
          </Said>
        );
      })}
      <Cut text={text} />
    </div>
  );
}
