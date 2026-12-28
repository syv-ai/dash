import { useCallback, useMemo, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { track } from '@renderer/platform';
import { ServedFrame } from '@renderer/features/editor/views';
import { IconButton } from '@renderer/ui/components';
import { usePageTheme, useSeen } from '@renderer/ui/hooks';
import { useModalLeave } from '@renderer/ui/primitives';
import { Banner, CopyButton, Dialog, DialogBody, DialogHeader } from '@renderer/ui/blocks';
import { lookMessage, widgetDocument, widgetLook, widgetTitle } from './widgetPage';
import { holdLarge, openLarge, runAgain, useWidgets, widgetName } from './widgetStore';

/** Until the page says how high it is. */
const FIRST_HEIGHT = 160;
/** Past it the page scrolls in its frame. */
const MOST_HEIGHT = 640;

interface WidgetProps {
  taskId: string;
  /** The page as Claude wrote it. */
  html: string;
}

/** A page Claude put in its reply, running in its place. It starts once it is seen: each is a process of its own. */
export function Widget({ taskId, html }: WidgetProps) {
  const [ref, isSeen] = useSeen<HTMLDivElement>();
  const name = widgetName({ taskId, html, isLarge: false });
  const large = widgetName({ taskId, html, isLarge: true });
  const isStopped = useWidgets((s) => s.stopped.has(name) || s.stopped.has(large));
  const isOpen = useWidgets((s) => s.large === large);
  const title = widgetTitle(html);
  const copy = <CopyButton text={html} title="Copy its code" />;
  return (
    <div ref={ref} className="group/widget overflow-hidden rounded-lg border border-line bg-well">
      <div className="flex items-center gap-1 border-b border-line py-1 pr-1.5 pl-3">
        <span className="type-caption min-w-0 flex-1 truncate">{title}</span>
        <div className="flex opacity-0 transition-opacity group-focus-within/widget:opacity-100 group-hover/widget:opacity-100 has-data-copied:opacity-100">
          {!isStopped && (
            <IconButton size="sm" title="Open large" onClick={() => openLarge(large)}>
              <Maximize2 size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          {copy}
        </div>
      </div>
      {isStopped ? (
        <Banner
          className="m-2"
          actions={[{ label: 'Run again', onAction: () => runAgain(name, large) }]}
        >
          Stopped: Dash didn’t answer while this ran.
        </Banner>
      ) : (
        <div className="p-3">
          {isSeen ? <WidgetFrame name={name} html={html} /> : <div className="h-40" />}
        </div>
      )}
      {isOpen && (
        <Dialog size="page" onClose={() => openLarge(null)}>
          <DialogHeader title={title} actions={copy} />
          <DialogBody>
            <LargeWidget name={large} html={html} />
          </DialogBody>
        </Dialog>
      )}
    </div>
  );
}

function LargeWidget({ name, html }: { name: string; html: string }) {
  const leave = useModalLeave();
  const hold = useCallback(
    (el: HTMLDivElement | null) => (el ? holdLarge(leave) : undefined),
    [leave],
  );
  return (
    <div ref={hold}>
      <WidgetFrame name={name} html={html} isLarge />
    </div>
  );
}

/** The page itself, in Dash's look and as high as it says; `isLarge` in the dialog, which scrolls for it. */
function WidgetFrame({
  name,
  html,
  isLarge = false,
}: {
  name: string;
  html: string;
  isLarge?: boolean;
}) {
  const height = useWidgets((s) => s.heights.get(name)) ?? FIRST_HEIGHT;
  const theme = usePageTheme();
  const look = useMemo(() => widgetLook(theme, isLarge ? '--dialog' : '--well'), [theme, isLarge]);
  // Only the look it starts with is in the page: a new page would lose what was done in it.
  const [firstLook] = useState(look);
  const page = useMemo(
    () => ({ version: name, html: widgetDocument(html, firstLook), isHeard: true }),
    [name, html, firstLook],
  );

  // '*' as the page's origin is opaque; it is told colours alone. Told as it loads, and,
  // as a ref is set anew where its callback is another, with each new look.
  const tellLook = useCallback(
    (el: HTMLIFrameElement | null) => el?.contentWindow?.postMessage(lookMessage(look), '*'),
    [look],
  );

  return (
    <ServedFrame
      ref={tellLook}
      page={page}
      title={widgetTitle(html)}
      height={isLarge ? height : Math.min(height, MOST_HEIGHT)}
      onLoad={(e) => {
        track('conversation_widget_run');
        tellLook(e.currentTarget);
      }}
      className="block w-full border-0"
    />
  );
}
