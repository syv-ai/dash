import { useMemo, type ReactNode } from 'react';
import type { CutText } from '@shared/conversation/transcript';
import { isAbsolutePath } from '@shared/paths';
import { ipc } from '@renderer/platform';
import {
  Meter,
  TraceCollapsible,
  TraceDetail,
  TraceLine,
  TraceTitle,
} from '@renderer/ui/primitives';
import { Markdown } from '@renderer/ui/blocks';
import { contextReport, type ContextItem, type ContextPart } from './contextReport';
import { FileLink } from './FileLink';
import { LINKED } from './LinkedText';
import { shownPath, toolName } from './toolLook';

/** What fills the session's context, as `/context` told it: a line for each part, which opens to what is in it. */
export function ContextView({ text: { text }, cwd }: { text: CutText; cwd: string }) {
  const report = useMemo(() => contextReport(text), [text]);
  if (!report) {
    return (
      <div className="type-prose">
        <Markdown text={text} size="prose" parts={LINKED} />
      </div>
    );
  }
  const { used, total, share, parts, onDemand, free, buffer } = report;
  const room = [free && `${free} free`, buffer && `${buffer} kept for auto-compact`];
  return (
    <section aria-label="Context" className="grid grid-cols-1 gap-4">
      <div className="grid gap-1.5">
        <Meter label={`${used} of ${total} tokens in the context`} value={share} />
        <p className="type-caption tabular-nums">{room.filter(Boolean).join(' · ')}</p>
      </div>
      <Parts parts={parts} cwd={cwd} bars />
      {onDemand.length > 0 && (
        <div className="grid grid-cols-1 gap-1">
          <h4 className="type-subheading">Loaded only when Claude needs them</h4>
          <Parts parts={onDemand} cwd={cwd} />
        </div>
      )}
    </section>
  );
}

function Parts({ parts, cwd, bars }: { parts: ContextPart[]; cwd: string; bars?: boolean }) {
  return (
    <div className="grid grid-cols-1">
      {parts.map((part) => (
        <Part key={part.name} part={part} cwd={cwd} hasBar={bars} />
      ))}
    </div>
  );
}

function Part({
  part: { name, tokens, share, items },
  cwd,
  hasBar,
}: {
  part: ContextPart;
  cwd: string;
  hasBar?: boolean;
}) {
  const figures: ReactNode = (
    <>
      {hasBar && (
        <span aria-hidden className="w-24">
          <Meter value={share} />
        </span>
      )}
      <span className="w-12 text-right">{tokens}</span>
    </>
  );
  if (!items.length) {
    return (
      <TraceLine>
        <TraceTitle>{name}</TraceTitle>
        <TraceDetail>{figures}</TraceDetail>
        {/* Where the lines that open have their chevron. */}
        <span className="w-3.5 shrink-0" />
      </TraceLine>
    );
  }
  return (
    <TraceCollapsible title={name} detail={figures}>
      <ul className="grid grid-cols-1 gap-1 text-sm">
        {items.map((item) => (
          <Item key={`${item.name} ${item.source}`} item={item} cwd={cwd} />
        ))}
      </ul>
    </TraceCollapsible>
  );
}

function Item({ item: { name, source, tokens }, cwd }: { item: ContextItem; cwd: string }) {
  return (
    <li className="flex items-baseline gap-2">
      <span className="min-w-0 wrap-anywhere">
        {isAbsolutePath(name) ? (
          <FileLink filePath={name}>{shownPath(name, cwd, ipc().getHomeDir())}</FileLink>
        ) : (
          toolName(name)
        )}
      </span>
      {source && !name.startsWith('mcp__') && (
        <span className="type-caption shrink-0">{source}</span>
      )}
      <span className="ml-auto shrink-0 text-ink-2 tabular-nums">{tokens}</span>
    </li>
  );
}
