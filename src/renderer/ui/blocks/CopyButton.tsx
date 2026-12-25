import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { useFlash } from '@renderer/ui/hooks';
import { IconButton } from '@renderer/ui/components';

/** Puts text on the clipboard; resolves once it is there, rejects if it failed. */
export type ClipboardWrite = (text: string) => void | Promise<void>;

const ClipboardWriteContext = React.createContext<ClipboardWrite | null>(null);

/**
 * How a copy button writes, given once at each React root (the platform's
 * `writeClipboard`, main's clipboard: the web one is unreliable on Linux): ui
 * reaches main only through what the app hands it. A copy button under no
 * provider throws, so a missing one fails loudly rather than silently.
 */
export const ClipboardWriteProvider = ClipboardWriteContext.Provider;

/** Copies `text`; shows a check for a moment once the write has landed. Its
 *  click, double click and Enter or Space stay its own, so a copy in a
 *  clickable row never opens the row; while it says Copied, a hover slot it
 *  sits in stays shown (`swap-shown`). `description`: a line under the title
 *  in its tooltip (what it copies). */
export function CopyButton({
  text,
  title = 'Copy',
  description,
}: {
  text: string;
  title?: string;
  description?: React.ReactNode;
}) {
  const write = React.useContext(ClipboardWriteContext);
  const [copied, flashCopied] = useFlash();
  if (!write) throw new Error('CopyButton needs a ClipboardWriteProvider above it');
  return (
    <IconButton
      size="sm"
      title={copied ? 'Copied' : title}
      description={copied ? undefined : description}
      data-copied={copied || undefined}
      onClick={(e) => {
        e.stopPropagation();
        void (async () => {
          try {
            await write(text);
            flashCopied();
          } catch (error) {
            // No layer above to tell: its `error` event is what reports it.
            window.reportError(error);
          }
        })();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      }}
    >
      {copied ? <Check size={14} strokeWidth={1.8} /> : <Copy size={14} strokeWidth={1.8} />}
    </IconButton>
  );
}
