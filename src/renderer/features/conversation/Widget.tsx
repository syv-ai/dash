import { useCallback, useState, type CSSProperties } from 'react';
import { Maximize2, RefreshCw } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { useSeen } from '@renderer/ui/hooks';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
} from '@renderer/ui/primitives';
import { Banner, CopyButton, Dialog, DialogBody, DialogHeader } from '@renderer/ui/blocks';
import { isParked, showPage, startAfresh } from './livePages';
import { widgetTitle } from './widgetPage';
import {
  foldWidget,
  openLarge,
  runAgain,
  usePageHeight,
  useWidgets,
  widgetName,
} from './widgetStore';

interface WidgetProps {
  taskId: string;
  /** The page as Claude wrote it. */
  html: string;
}

/**
 * A page Claude put in its reply, running in its place. It starts once it is seen, as each is a
 * process of its own, and runs on when its task is left (`livePages`).
 */
export function Widget({ taskId, html }: WidgetProps) {
  const [ref, isSeen] = useSeen<HTMLDivElement>();
  const name = widgetName(taskId, html);
  // One that ran before is there at once, at its height, so the rows around it hold still.
  const [wasRunning] = useState(() => isParked(name));
  const isStopped = useWidgets((s) => s.stopped.has(name));
  const isLarge = useWidgets((s) => s.large === name);
  // While it is open large its height is the dialog's: the reply behind keeps the one it had.
  const height = usePageHeight(name, false);
  const [ownHeight, setOwnHeight] = useState(height);
  if (!isLarge && ownHeight !== height) setOwnHeight(height);
  const isFolded = useWidgets((s) => s.folded.has(name));
  // Another place, and so a page from its beginning.
  const run = useWidgets((s) => s.runs.get(name));
  const refresh = () => startAfresh(name);
  const title = widgetTitle(html);
  const copy = <CopyButton text={html} title="Copy its code" />;
  return (
    <div ref={ref} className="overflow-hidden rounded-lg border border-line">
      <Collapsible open={!isFolded} onOpenChange={(open) => foldWidget(name, !open)}>
        <div className="flex items-center gap-1 pr-1.5">
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg py-2 pl-2 text-left">
            <DisclosureChevron />
            <span className="type-caption min-w-0 truncate">{title}</span>
          </CollapsibleTrigger>
          <div className="flex">
            {!isStopped && !isFolded && <Refresh onRefresh={refresh} />}
            {!isStopped && (
              <IconButton size="sm" title="Open large" onClick={() => openLarge(name)}>
                <Maximize2 size={14} strokeWidth={1.8} />
              </IconButton>
            )}
            {copy}
          </div>
        </div>
        {/* Folded, the page stays, with what was done in it. */}
        <CollapsibleContent lazy>
          <div className="border-t border-line">
            {isStopped ? (
              <Banner
                className="m-2"
                actions={[
                  { label: 'Run again', onAction: () => runAgain(name) },
                  {
                    // What was filled in may be what stopped it.
                    label: 'Start afresh',
                    onAction: () => {
                      startAfresh(name);
                      runAgain(name);
                    },
                  },
                ]}
              >
                Stopped: Dash didn’t answer while this ran.
              </Banner>
            ) : (
              <div className="p-3">
                {/* As high before its page is drawn, or the conversation would shrink for a frame, and
                    take the scroll that makes for the person going up. */}
                <div
                  className="min-h-(--page-height)"
                  style={{ '--page-height': `${ownHeight}px` } as CSSProperties}
                >
                  {(isSeen || wasRunning) && !isLarge && (
                    <Place key={run} name={name} html={html} />
                  )}
                </div>
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
      {isLarge && (
        <Dialog size="page" onClose={() => openLarge(null)}>
          <DialogHeader
            title={title}
            actions={
              <>
                <Refresh onRefresh={refresh} />
                {copy}
              </>
            }
          />
          <DialogBody>
            <Place key={run} name={name} html={html} />
          </DialogBody>
        </Dialog>
      )}
    </div>
  );
}

function Refresh({ onRefresh }: { onRefresh: () => void }) {
  return (
    <IconButton size="sm" title="Start it again" onClick={onRefresh}>
      <RefreshCw size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

/** Where the page shows: here while this is on screen, and out of sight after. */
function Place({ name, html }: { name: string; html: string }) {
  // React lets go of a ref before it takes the element out of the document, and a page that
  // leaves the document starts afresh.
  const place = useCallback(
    (el: HTMLDivElement | null) => (el ? showPage(name, html, el) : undefined),
    [name, html],
  );
  return <div ref={place} />;
}
