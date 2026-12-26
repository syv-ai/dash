import { useCallback, useRef, type ChangeEvent } from 'react';
import type { Stretch } from '@shared/message';
import { ArrowUp, Square } from 'lucide-react';
import { Button, SuggestionMenu, Textarea } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { cycleMode, interrupt, sendDraft, setDraft, useDocks } from './dockStore';
import { TAKES_KEYS } from './dockFocus';
import { useCompletion } from './useCompletion';
import { useNamed } from './useNamed';

interface ComposerProps {
  taskId: string;
  /** The task's folder, whose files `@` lists. */
  cwd: string;
  busy: boolean;
  /** The permission mode, as Claude Code words it. */
  mode: string | null;
}

/** The ways text comes in that are the person's own writing; any other (a paste, a drop, an undo that may bring one back) counts as a paste. */
const TYPED = new Set([
  ...['insertText', 'insertLineBreak', 'insertParagraph', 'insertReplacementText'],
  ...['insertCompositionText', 'insertFromComposition'],
]);

/** How an edit's new text came in. A drop leaves what it put there selected, a paste the caret after it. */
function insertedBy(
  { nativeEvent, target }: ChangeEvent<HTMLTextAreaElement>,
  pasteStart: number | null,
): 'typed' | Stretch {
  const { inputType = '' } = nativeEvent as InputEvent;
  if (TYPED.has(inputType) || inputType.startsWith('delete')) return 'typed';
  return { start: pasteStart ?? target.selectionStart, end: target.selectionEnd };
}

/** The message box. Enter sends, Shift+Enter starts a line, Escape stops the turn; an open `/` or `@` list has them first. */
export function Composer({ taskId, cwd, busy, mode }: ComposerProps) {
  const draft = useDocks((s) => s.drafts[taskId] ?? '');

  const field = useRef<HTMLTextAreaElement>(null);
  /** Where the caret stood as a paste began. */
  const pasteStart = useRef<number | null>(null);
  const setText = useCallback(
    (text: string, edit?: ChangeEvent<HTMLTextAreaElement>) => {
      setDraft(taskId, text, edit ? insertedBy(edit, pasteStart.current) : 'typed');
      pasteStart.current = null;
    },
    [taskId],
  );
  const named = useNamed(taskId, cwd, draft);
  const send = useCallback(() => void sendDraft(taskId), [taskId]);
  const completion = useCompletion({ field, taskId, cwd, text: draft, setText, send });

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // An Enter that ends a composition is the input method's.
    if (e.nativeEvent.isComposing) return;
    if (completion.onKeyDown(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && busy) {
      e.preventDefault();
      void interrupt(taskId);
    } else if (e.key === 'Tab' && e.shiftKey && mode) {
      e.preventDefault();
      void cycleMode(taskId);
    }
  };

  return (
    <div className="mb-4 flex flex-col gap-2 rounded-xl border border-line bg-raised px-3 py-2.5">
      <SuggestionMenu {...completion.menu} side="top" size="field">
        <Textarea
          {...TAKES_KEYS}
          ref={field}
          variant="prose"
          autoGrow={{ minRows: 1, maxRows: 12 }}
          named={named}
          aria-label="Message to Claude"
          placeholder={
            busy ? 'Message Claude; it is queued until the turn takes it' : 'Message Claude'
          }
          value={draft}
          onChange={completion.onChange}
          onPaste={(e) => (pasteStart.current = e.currentTarget.selectionStart)}
          onSelect={completion.onSelect}
          onKeyDown={onKeyDown}
          data-owns-escape={completion.menu.open}
        />
      </SuggestionMenu>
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
