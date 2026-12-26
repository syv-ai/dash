import { ArrowUp, Square } from 'lucide-react';
import { Button, Textarea } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { cycleMode, interrupt, sendDraft, setDraft, useDocks } from './dockStore';
import { TAKES_KEYS } from './dockFocus';

interface ComposerProps {
  taskId: string;
  busy: boolean;
  /** The permission mode, as Claude Code words it. */
  mode: string | null;
}

/** The message box. Enter sends, Shift+Enter starts a line, Escape stops the turn. */
export function Composer({ taskId, busy, mode }: ComposerProps) {
  const draft = useDocks((s) => s.drafts[taskId] ?? '');

  const onKeyDown = (e: React.KeyboardEvent) => {
    // An Enter that ends a composition is the input method's.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      void sendDraft(taskId);
    } else if (e.key === 'Escape' && busy) {
      e.preventDefault();
      void interrupt(taskId);
    } else if (e.key === 'Tab' && e.shiftKey && mode) {
      e.preventDefault();
      void cycleMode(taskId);
    }
  };

  return (
    <div className="mx-4 mb-4 flex flex-col gap-2 rounded-xl border border-line bg-raised px-3 py-2.5">
      <Textarea
        {...TAKES_KEYS}
        variant="bare"
        autoGrow={{ minRows: 1, maxRows: 12 }}
        aria-label="Message to Claude"
        placeholder={
          busy ? 'Message Claude; it is queued until the turn takes it' : 'Message Claude'
        }
        value={draft}
        onChange={(e) => setDraft(taskId, e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="flex items-center gap-1">
        {mode && (
          <Button variant="ghost" size="xs" onClick={() => void cycleMode(taskId)}>
            {mode}
          </Button>
        )}
        <span className="flex-1" />
        {busy && (
          <IconButton title="Stop" size="sm" onClick={() => void interrupt(taskId)}>
            <Square size={14} strokeWidth={1.8} />
          </IconButton>
        )}
        <IconButton
          title="Send"
          size="sm"
          variant="ink"
          disabled={!draft.trim()}
          onClick={() => void sendDraft(taskId)}
        >
          <ArrowUp size={14} strokeWidth={1.8} />
        </IconButton>
      </div>
    </div>
  );
}
