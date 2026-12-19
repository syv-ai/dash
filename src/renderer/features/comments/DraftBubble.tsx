import type { ComponentProps } from 'react';
import { BubbleHeader } from './BubbleHeader';
import { BubbleShell } from './BubbleShell';
import { CommentInputBar, type ComposerKind } from './CommentInputBar';
import type { ComposeTarget } from '@renderer/features/editor';

interface Props {
  range: ComposeTarget;
  /** The edited comment's text; empty for a fresh draft. */
  initialText: string;
  /** Where its tail points; null for none (a draft on the whole file). */
  tailLeftPx: number | null;
  submitLabel?: string;
  /** A fresh draft's note/comment switch; absent when editing. */
  kind?: ComposerKind;
  /** Editing a persisted card: its header, kept as it was read, so only the
   *  text turns editable and the footer grows below it. */
  editing?: ComponentProps<typeof BubbleHeader>;
  /** Save the note and send it to the agent at once. */
  onSendNow?(text: string): void;
  onSubmit(text: string): void;
  onCancel(): void;
}

/** CommentInputBar in the persisted card's shell, so writing and reading feel like one
 *  material; an edit keeps the card's header and rule. Always shade 1 (no overlap yet). */
export function DraftBubble({
  range,
  initialText,
  tailLeftPx,
  submitLabel,
  kind,
  editing,
  onSendNow,
  onSubmit,
  onCancel,
}: Props) {
  const ruleKind = editing?.kind ?? kind?.value;
  return (
    <BubbleShell
      shade={1}
      hasTail={tailLeftPx !== null}
      tailLeftPx={tailLeftPx ?? 0}
      rule={ruleKind ? (ruleKind === 'note' ? 'dashed' : 'solid') : undefined}
    >
      <div className="flex flex-col gap-2">
        <CommentInputBar
          lineRange={range}
          header={editing && <BubbleHeader {...editing} />}
          cancelButton={!!editing}
          initialText={initialText}
          submitLabel={submitLabel}
          kind={kind}
          onSendNow={onSendNow}
          onSubmit={onSubmit}
          onCancel={onCancel}
        />
      </div>
    </BubbleShell>
  );
}
