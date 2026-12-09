import type { CSSProperties } from 'react';
import { useSignal, type BoundEditor } from '@renderer/features/editor';
import { PrThreadCard } from './PrThreadCard';
import { threadAfter, type ThreadZones } from './threadZones';
import type { PrThreadContext } from './usePrThreadContext';

const MIN_CARD_PX = 320;
const MAX_CARD_PX = 640;

interface Props {
  /** The pane's thread zones on its Monaco widget: the threads drawn are the
   *  ones it reserved room for. */
  zones: ThreadZones;
  context: PrThreadContext;
  /** The pane's widget, for its geometry; null while none is bound. */
  editor: BoundEditor | null;
  area: HTMLDivElement | null;
}

/**
 * PR review threads drawn under the lines they were left on: each card an
 * overlay in the editor area, which `threadZones` moves onto the room it
 * reserved under the thread's line.
 */
export function PrThreadOverlay({ editor, ...props }: Props) {
  return editor ? <Cards editor={editor} {...props} /> : null;
}

function Cards({ zones, context, area, editor }: Omit<Props, 'editor'> & { editor: BoundEditor }) {
  const threads = useSignal(zones.threads);
  // Drawn from the editor's geometry: read again as it lays out.
  useSignal(zones.layout);
  if (!area || threads.length === 0) return null;
  const { modified } = editor;
  const layout = modified.getLayoutInfo();
  const editorX =
    (modified.getDomNode()?.getBoundingClientRect().left ?? 0) - area.getBoundingClientRect().left;
  const left = editorX + layout.contentLeft;
  const width = Math.min(
    Math.max(Math.round(layout.contentWidth * 0.7), MIN_CARD_PX),
    MAX_CARD_PX,
    layout.width - layout.contentLeft - 16,
  );

  return (
    <div
      className="pointer-events-none absolute inset-0 z-5 overflow-hidden"
      style={{ '--card-left': `${left}px`, '--card-width': `${width}px` } as CSSProperties}
    >
      {threads.map((t) => (
        <div
          key={t.id}
          ref={zones.wrapperRef(t.id)}
          // Off-screen (`zone-unplaced`) until its zone places it; rings
          // the card, its corners, when the arrows stop on it.
          className="zone-unplaced zone-stop-host pointer-events-auto absolute left-(--card-left) w-(--card-width) rounded-xl"
        >
          <PrThreadCard
            thread={t}
            context={context}
            elevated
            defaultOpen={!t.resolved}
            stop={threadAfter(t)}
          />
        </div>
      ))}
    </div>
  );
}
