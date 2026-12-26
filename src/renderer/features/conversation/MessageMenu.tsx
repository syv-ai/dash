import { useRef, useState, type ReactNode } from 'react';
import { Copy, TextQuote } from 'lucide-react';
import { writeClipboard } from '@renderer/platform';
import { focus } from '@renderer/state/keyboard';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
} from '@renderer/ui/primitives';
import { quoteInDraft } from './dockStore';

const selectedText = (): string => window.getSelection()?.toString().trim() ?? '';

/** A message and its right-click menu: it acts on the text selected there, else on the whole message. */
export function MessageMenu({
  taskId,
  text,
  children,
  'data-row': row,
}: {
  taskId: string;
  /** The message as it was written. */
  text: string;
  children: ReactNode;
  'data-row': string;
}) {
  const [selected, setSelected] = useState('');
  const before = useRef('');
  const quoted = useRef(false);

  const onContextMenu = () => {
    // macOS selects the word under the press; only a selection made before it is meant.
    const isMeant = selectedText() === before.current;
    if (!isMeant) window.getSelection()?.removeAllRanges();
    setSelected(isMeant ? before.current : '');
  };
  const quote = (what: string) => {
    quoted.current = true;
    quoteInDraft(taskId, what);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        data-row={row}
        className="block"
        onPointerDownCapture={() => {
          before.current = selectedText();
        }}
        onContextMenu={onContextMenu}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          if (!quoted.current) return;
          quoted.current = false;
          e.preventDefault();
          focus.to('agent');
        }}
      >
        <ContextMenuItems
          items={
            selected
              ? [
                  { label: 'Copy', icon: Copy, onSelect: () => writeClipboard(selected) },
                  { label: 'Quote', icon: TextQuote, onSelect: () => quote(selected) },
                  'separator',
                  { label: 'Copy message', onSelect: () => writeClipboard(text) },
                ]
              : [
                  { label: 'Copy message', icon: Copy, onSelect: () => writeClipboard(text) },
                  { label: 'Quote message', icon: TextQuote, onSelect: () => quote(text) },
                ]
          }
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
