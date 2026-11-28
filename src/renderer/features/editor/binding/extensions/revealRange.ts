import type { TextRange } from '@renderer/lib';
import type { EditorExtension } from '../EditorController';

export interface RevealRangeContext {
  /** Show this range once the file is on screen (go-to-definition, openFileAt). */
  reveal: { range: TextRange; nonce: number } | null;
  /** The range is on screen: the request is done. */
  onRevealed(nonce: number): void;
  /** The file is loaded and on screen. */
  ready: boolean;
}

/** A range asked for from outside: centred, selected and focused, once. */
export function revealRangeExtension(): EditorExtension<RevealRangeContext> {
  let done: number | null = null;
  return {
    attach({ modified, monaco }, first) {
      const apply = ({ reveal, onRevealed, ready }: RevealRangeContext) => {
        if (!reveal || !ready || done === reveal.nonce) return;
        done = reveal.nonce;
        modified.revealRangeInCenter(reveal.range, monaco.editor.ScrollType.Smooth);
        modified.setSelection(reveal.range);
        modified.focus();
        onRevealed(reveal.nonce);
      };
      apply(first);
      return { update: apply, dispose: () => {} };
    },
  };
}
