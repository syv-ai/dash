import { useRef, useState, type ReactNode } from 'react';
import { Bot, Loader2, MessageSquare, Send } from 'lucide-react';
import type { DiffCommentKind } from '@shared/diffComments';
import { Button, Kbd, Avatar, SuggestionMenu, Textarea, Tooltip } from '@renderer/ui/primitives';
import { Segmented } from '@renderer/ui/components';
import { useSuggestionField } from '@renderer/ui/hooks';
import { chordKeys, isSubmitChord, submitChord } from '@renderer/lib';
import { KindLabel } from './KindLabel';
import { MENTION } from './mentions';

/** The other kind: what Shift+Tab flips the composer to.
 *  @internal Test seam: CommentInputBar.test.ts checks the flip alone. */
export const otherKind = (k: DiffCommentKind): DiffCommentKind =>
  k === 'note' ? 'comment' : 'note';

/** What a key does in the composer's field. */
export type ComposerKey = 'switchKind' | 'submit' | 'sendNow' | 'cancel' | null;

/**
 * Shift+Tab flips the kind where both can be written (`canSwitch`), and
 * elsewhere leaves the field as anywhere; the submit chord saves, with ⇧ also
 * sends where there is a send (`canSend`: a note), else saves all the same;
 * Escape cancels.
 * @internal Test seam: CommentInputBar.test.ts reads the keys without a DOM.
 */
export function composerKey(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  can: { canSwitch: boolean; canSend: boolean },
): ComposerKey {
  if (e.key === 'Tab' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    return can.canSwitch ? 'switchKind' : null;
  }
  if (isSubmitChord(e)) return e.shiftKey && can.canSend ? 'sendNow' : 'submit';
  return e.key === 'Escape' ? 'cancel' : null;
}

/** A fresh draft's kind and the switch that picks it. */
export interface ComposerKind {
  value: DiffCommentKind;
  /** Pick the kind; null where only notes can be written (no pull request). */
  onChange: ((kind: DiffCommentKind) => void) | null;
}

interface Props {
  /** What it is written on, named in its header: lines, or the whole file. */
  lineRange: { start: number; end: number } | 'file' | null;
  initialText: string;
  onSubmit: (text: string) => void;
  onCancel: () => void;
  /** Defaults by kind: "Note to the agent…" / "Comment for the author…". */
  placeholder?: string;
  submitLabel?: string;
  /** The note/comment switch (fresh drafts only); with no `onChange` (no PR to
   *  comment on) just the kind's name, since a choice of one isn't a choice. */
  kind?: ComposerKind;
  /** The top line in place of the range and switch: an edited card's own
   *  header, so editing keeps its layout. */
  header?: ReactNode;
  /** A Cancel button beside submit, for editing what exists (Esc cancels
   *  either way). */
  cancelButton?: boolean;
  /** Save a note and send it to the agent at once (button and the submit chord with ⇧). */
  onSendNow?: (text: string) => void;
  /** People `@` completes from (a PR's participants); none, no completion. */
  mentions?: readonly string[];
  /** What it submits is under way (a reply posting): submit waits. */
  busy?: boolean;
}

const PLACEHOLDERS: Record<DiffCommentKind | 'none', string> = {
  note: 'Note to the agent…',
  comment: 'Comment for the author…',
  none: 'Describe the change…',
};

/** The composer: a growing textarea, the submit chord (⌘↵) to submit; with `kind`, the
 *  note/comment switch (Shift+Tab flips it where comments can be written); with
 *  `onSendNow`, Send to agent for a note. */
export function CommentInputBar({
  lineRange,
  initialText,
  onSubmit,
  onCancel,
  placeholder,
  submitLabel = 'Add',
  kind,
  header,
  cancelButton = false,
  onSendNow,
  mentions,
  busy = false,
}: Props) {
  const [text, setText] = useState(initialText);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const mention = useSuggestionField({ field, text, setText, trigger: MENTION, source: mentions });
  const trimmed = text.trim();
  const submit = () => {
    if (trimmed && !busy) onSubmit(trimmed);
  };
  const sendNow = onSendNow && (kind?.value ?? 'note') === 'note' ? onSendNow : null;
  const rangeLabel = !lineRange
    ? ''
    : lineRange === 'file'
      ? 'File'
      : lineRange.start === lineRange.end
        ? `Line ${lineRange.start}`
        : `Lines ${lineRange.start}–${lineRange.end}`;
  const pickKind = kind?.onChange ?? null;
  return (
    <>
      {header ??
        ((rangeLabel || kind) && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1">
            {kind && !pickKind && <KindLabel kind={kind.value} />}
            {kind && pickKind && (
              <Segmented
                size="sm"
                fullWidth={false}
                aria-label="What this is"
                value={kind.value}
                onChange={(k) => pickKind?.(k)}
                options={[
                  {
                    value: 'note',
                    label: 'Note to agent',
                    icon: <Bot size={14} strokeWidth={1.8} />,
                  },
                  {
                    value: 'comment',
                    label: 'Comment for author',
                    icon: <MessageSquare size={14} strokeWidth={1.8} />,
                  },
                ]}
              />
            )}
            <span className="type-caption truncate tabular-nums">{rangeLabel}</span>
          </div>
        ))}
      <SuggestionMenu
        open={mention.open}
        label="People on this PR"
        items={mention.items.map((name) => ({
          value: name,
          label: name,
          leading: <Avatar name={name} />,
        }))}
        active={mention.active}
        onActiveChange={mention.setActive}
        onPick={mention.pick}
        onClose={mention.close}
      >
        <Textarea
          ref={field}
          autoFocus
          // Grows with its text, so a long comment needn't scroll in a little box.
          autoGrow={{ minRows: 3, maxRows: 20 }}
          // Marker the surrounding <Modal>'s Esc looks for: when focus is in
          // here, Esc cancels the draft instead of closing the modal.
          data-diff-comment-input="true"
          value={text}
          onChange={mention.onChange}
          onSelect={mention.onSelect}
          onKeyDown={(e) => {
            // Stop ALL keys (incl. Escape) from bubbling to the surrounding
            // Modal — the popover handles its own dismiss via onCancel.
            e.stopPropagation();
            // An open @mention list takes ↑↓ ↵ ⇥ Esc first.
            if (mention.onKeyDown(e)) return;
            const act = composerKey(e, { canSwitch: !!kind && !!pickKind, canSend: !!sendNow });
            if (!act) return;
            e.preventDefault();
            if (act === 'switchKind') {
              if (kind && pickKind) pickKind(otherKind(kind.value));
            } else if (act === 'submit') submit();
            else if (act === 'sendNow') {
              if (sendNow && trimmed) sendNow(trimmed);
            } else onCancel();
          }}
          placeholder={placeholder ?? PLACEHOLDERS[kind?.value ?? 'none']}
          variant="bare"
        />
      </SuggestionMenu>
      {/* One line: the keys alone hint at the shortcut (their tooltip says
          what for), so the buttons never push it onto two lines. */}
      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        <Tooltip content={{ title: submitLabel, shortcut: chordKeys(submitChord()) }}>
          <span className="flex min-w-0 flex-1 items-center gap-0.5">
            {chordKeys(submitChord()).map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </span>
        </Tooltip>
        {sendNow && (
          <Tooltip
            content={{
              title: 'Save and send to the agent',
              shortcut: chordKeys(submitChord(true)),
            }}
          >
            <Button
              size="sm"
              variant="secondary"
              disabled={!trimmed}
              onClick={() => sendNow(trimmed)}
            >
              <Send size={14} strokeWidth={1.8} />
              Send to agent
            </Button>
          </Tooltip>
        )}
        {cancelButton && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" onClick={submit} disabled={!trimmed || busy}>
          {busy && <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </>
  );
}
