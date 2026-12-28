import { useCallback, useMemo, useState } from 'react';
import { track } from '@renderer/platform';
import { ServedFrame } from '@renderer/features/editor/views';
import { usePageTheme } from '@renderer/ui/hooks';
import { fieldsMessage, lookMessage, widgetDocument, widgetLook, widgetTitle } from './widgetPage';
import { fieldsOf, usePageHeight, useWidgets } from './widgetStore';

/** A page in Dash's look and as high as it says; in the dialog, which scrolls for it, to its end. */
export function PageFrame({ name, html }: { name: string; html: string }) {
  const isLarge = useWidgets((s) => s.large === name);
  const height = usePageHeight(name, isLarge);
  const theme = usePageTheme();
  const look = useMemo(() => widgetLook(theme), [theme]);
  // Only the look it starts with is in the page: a new page would lose what was done in it.
  const [firstLook] = useState(look);
  const page = useMemo(
    () => ({ version: name, html: widgetDocument(html, firstLook), isHeard: true }),
    [name, html, firstLook],
  );

  // '*' as the page's origin is opaque; it is told colours, and what it said itself (`fieldsOf`).
  // Told its look as it loads, and, as a ref is set anew where its callback is another, with each new one.
  const tellLook = useCallback(
    (el: HTMLIFrameElement | null) => el?.contentWindow?.postMessage(lookMessage(look), '*'),
    [look],
  );

  return (
    <ServedFrame
      ref={tellLook}
      page={page}
      title={widgetTitle(html)}
      height={height}
      onLoad={(e) => {
        track('conversation_widget_run');
        tellLook(e.currentTarget);
        const fields = fieldsOf(name);
        if (fields.length > 0) {
          e.currentTarget.contentWindow?.postMessage(fieldsMessage(fields), '*');
        }
      }}
      className="block w-full border-0 scheme-light dark:scheme-dark"
    />
  );
}
