import { useCallback, useRef, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Stretch } from '@shared/message';
import { ArrowUp, Plus, Square } from 'lucide-react';
import {
  Button,
  InputGroup,
  InputGroupAddon,
  InputGroupField,
  InputGroupSend,
  SuggestionMenu,
  Textarea,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { caretRow } from '@renderer/ui/hooks';
import { AttachedFiles } from './AttachedFiles';
import {
  attachFiles,
  attachPasted,
  detachFile,
  draftIn,
  recall,
  sendDraft,
  setDraft,
  takeBack,
  useDrafts,
} from './draftStore';
import { cycleMode, interrupt } from './dockStore';
import { focusRunning, TAKES_KEYS } from './dockFocus';
import { useCompletion } from './useCompletion';
import { useNamed } from './useNamed';
import { VersionUntested } from './VersionUntested';

interface ComposerProps {
  taskId: string;
  /** The task's folder, whose files `@` lists. */
  cwd: string;
  busy: boolean;
  /** Messages sent mid-turn still wait for it. */
  queued: boolean;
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

/** An arrow that would only move the caret: nothing held, nothing selected. */
const isPlain = (e: React.KeyboardEvent<HTMLTextAreaElement>) =>
  !(e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) &&
  e.currentTarget.selectionStart === e.currentTarget.selectionEnd;

/** The message box. Enter sends, Shift+Enter starts a line, Escape stops the turn, ↑ and ↓ at its edges go through what was sent before, and ↓ from an empty one to what runs under it; an open `/` or `@` list has them first. */
export function Composer({ taskId, cwd, busy, queued, mode }: ComposerProps) {
  const { message, files, recall: recalled } = useDrafts((s) => draftIn(s, taskId));
  const draft = message.text;
  /** As it was sent: once changed it is a message like any other. */
  const isRecalled = !!recalled && recalled.messages[recalled.at]?.text === draft;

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

  /** ↑ (`by` 1) or ↓ (-1), where the caret has no row to go to. The next press goes on from the edge it came to. */
  const goThroughSent = async (by: 1 | -1) => {
    if (by === 1 && queued) return void takeBack(taskId);
    if (!(await recall(taskId, by))) return;
    // The caret can only be put in the text once that is in the field.
    flushSync(() => {});
    const el = field.current;
    const caret = by === 1 ? el?.value.length : 0;
    el?.setSelectionRange(caret ?? 0, caret ?? 0);
  };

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
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && isPlain(e)) {
      const { isFirst, isLast } = caretRow(e.currentTarget);
      const isUp = e.key === 'ArrowUp';
      if (!isUp && !draft && !recalled && focusRunning(e.currentTarget)) return e.preventDefault();
      if (!(isUp ? isFirst : isLast && recalled)) return;
      e.preventDefault();
      void goThroughSent(isUp ? 1 : -1);
    }
  };

  return (
    <div className="mb-4">
      <InputGroup>
        {files.length > 0 && (
          <AttachedFiles
            files={files}
            onRemove={(path) => {
              detachFile(taskId, path);
              // Its button goes with it.
              field.current?.focus();
            }}
          />
        )}
        <InputGroupField>
          <SuggestionMenu {...completion.menu} side="top" size="field">
            <Textarea
              {...TAKES_KEYS}
              ref={field}
              variant="prose"
              autoGrow={{ minRows: 1, maxRows: 12 }}
              named={named}
              aria-label="Message to Claude"
              placeholder={
                queued
                  ? 'Press ↑ to edit what is queued'
                  : busy
                    ? 'Message Claude; it is queued until the turn takes it'
                    : 'Message Claude'
              }
              value={draft}
              onChange={completion.onChange}
              onPaste={(e) => {
                if (attachPasted(taskId, cwd, e.clipboardData)) e.preventDefault();
                else pasteStart.current = e.currentTarget.selectionStart;
              }}
              // No list opens on a recalled `/` or `@`: it would take the arrows that go on from it.
              onSelect={() => !isRecalled && completion.onSelect()}
              onKeyDown={onKeyDown}
              data-owns-escape={completion.menu.open}
            />
          </SuggestionMenu>
        </InputGroupField>
        <InputGroupAddon>
          <IconButton
            title="Attach files"
            size="sm"
            onClick={() => void attachFiles(taskId, cwd).then(() => field.current?.focus())}
          >
            <Plus size={14} strokeWidth={1.8} />
          </IconButton>
          {mode && (
            <Button variant="ghost" size="xs" onClick={() => void cycleMode(taskId)}>
              {mode}
            </Button>
          )}
          <VersionUntested taskId={taskId} />
          <span className="flex-1" />
          {isRecalled && (
            <span role="status" className="type-caption tabular-nums">
              History {recalled.messages.length - recalled.at} of {recalled.messages.length - 1}
            </span>
          )}
          {busy && (
            <IconButton title="Stop" size="sm" onClick={() => void interrupt(taskId)}>
              <Square size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          <InputGroupSend title="Send" disabled={!draft.trim() && !files.length} onClick={send}>
            <ArrowUp size={14} strokeWidth={1.8} />
          </InputGroupSend>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
