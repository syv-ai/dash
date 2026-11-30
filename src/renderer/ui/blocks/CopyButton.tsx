import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { useFlash } from '@renderer/ui/hooks';
import { IconButton } from '@renderer/ui/components';

/** Puts text on the clipboard; resolves once it is there, rejects if it failed. */
export type ClipboardWrite = (text: string) => void | Promise<void>;

const ClipboardWriteContext = React.createContext<ClipboardWrite | null>(null);

/**
 * How a copy button writes, given once at each React root (the platform's
 * `writeClipboard`, main's clipboard: the web one is unreliable on Linux): a
 * primitive does not reach main (D89, D94). A copy button under no provider
 * throws, so a missing one fails loudly rather than silently.
 */
export const ClipboardWriteProvider = ClipboardWriteContext.Provider;

/** Copies `text`; shows a check for a moment once the write has landed. */
export function CopyButton({ text, title = 'Copy' }: { text: string; title?: string }) {
  const write = React.useContext(ClipboardWriteContext);
  const [copied, flashCopied] = useFlash();
  if (!write) throw new Error('CopyButton needs a ClipboardWriteProvider above it');
  return (
    <IconButton
      size="sm"
      title={copied ? 'Copied' : title}
      data-copied={copied || undefined}
      onClick={() => {
        void (async () => {
          try {
            await write(text);
            flashCopied();
          } catch (error) {
            console.error('[CopyButton] copy failed', error);
          }
        })();
      }}
    >
      {copied ? <Check size={14} strokeWidth={1.8} /> : <Copy size={14} strokeWidth={1.8} />}
    </IconButton>
  );
}
