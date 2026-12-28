import type { Ref } from 'react';
import type { PanelItem } from '@shared/conversation/panel';
import { DetailItem, DetailList } from '@renderer/ui/blocks';
import { Patch } from './CallText';
import { LinkedText } from './LinkedText';
import { passagesOf, type Passage } from './panelBody';
import { RemoteControlCode } from './RemoteControlCode';

/** What a panel says beside its options: words, facts, and what it quotes. */
export function PanelText({
  taskId,
  items,
  ref,
}: {
  taskId: string;
  items: readonly PanelItem[];
  ref?: Ref<HTMLDivElement>;
}) {
  if (!passagesOf(items).length) return null;
  return (
    <div
      ref={ref}
      className="scrollbar-thin-hover conversation-asked flex flex-col gap-2 select-text"
    >
      <Passages taskId={taskId} items={items} />
    </div>
  );
}

/** The same, for what scrolls around it. */
export const Passages = ({ taskId, items }: { taskId: string; items: readonly PanelItem[] }) =>
  passagesOf(items).map((passage, i) => <PassageView key={i} taskId={taskId} passage={passage} />);

function PassageView({ taskId, passage }: { taskId: string; passage: Passage }) {
  switch (passage.kind) {
    case 'facts':
      return (
        <DetailList>
          {passage.facts.map(({ label, value }, i) => (
            <DetailItem key={i} label={label} text={value}>
              <LinkedText text={value} />
            </DetailItem>
          ))}
        </DetailList>
      );
    case 'diff':
      return <Patch lines={passage.lines} />;
    case 'quote':
      return (
        <pre className="rounded-lg bg-ground px-3 py-2 font-mono text-sm whitespace-pre-wrap text-ink-2 wrap-anywhere">
          {passage.text}
        </pre>
      );
    case 'text':
      return (
        <div className="flex flex-col items-start gap-2">
          <p className="type-body whitespace-pre-wrap wrap-anywhere">
            <LinkedText text={passage.text} />
          </p>
          <RemoteControlCode taskId={taskId} text={passage.text} />
        </div>
      );
  }
}

/** What a panel adds under or between its options, quieter than they are. */
export function PanelCaption({ items }: { items: readonly PanelItem[] }) {
  const lines = passagesOf(items).flatMap((passage) =>
    passage.kind === 'facts'
      ? passage.facts.map(({ label, value }) => `${label}: ${value}`)
      : passage.kind === 'diff'
        ? passage.lines
        : [passage.text],
  );
  if (!lines.length) return null;
  return (
    <p className="type-caption shrink-0 whitespace-pre-wrap wrap-anywhere select-text">
      <LinkedText text={lines.join('\n')} />
    </p>
  );
}
