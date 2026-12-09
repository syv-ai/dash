import type { Chord } from '@shared/keyChord';
import { matchesChord, type KeyLike, type Os } from '@renderer/lib';
import type { Command } from './commands';
import type { Pane, PaneKind } from './focus';

/** What the decision reads of the page at the key. */
export interface KeyContext {
  os: Os;
  pane: Pick<Pane, 'kind'> | null;
  /** The focused pane's widget keeps this key, read as the key went down: before any widget acted on it. */
  paneOwns: boolean;
  /** Focus is in a plain text field: an input, a textarea or contenteditable outside Monaco and xterm. */
  typing: boolean;
  /** The Settings recorder is listening. */
  suspended: boolean;
}

/** `take`: prevent the key and stop it; `run` is null for an auto-repeat. */
export type KeyVerdict = { take: false } | { take: true; run: (() => void) | null };

/** A command as the decision sees it: its chords and its handler now (null: inert). */
export interface Candidate {
  command: Pick<Command, 'id' | 'panes'>;
  chords: readonly Chord[];
  handler: (() => void) | null;
}

type KeyEventLike = KeyLike & { repeat: boolean; defaultPrevented: boolean };

const LEAVE: KeyVerdict = { take: false };
const TERMINALS: readonly PaneKind[] = ['agentTerminal', 'shellDrawer'];
const F_KEY = /^F\d{1,2}$/;
// Ctrl with these is no text editing and no terminal control code.
const CTRL_SAFE_KEYS = /^(F\d{1,2}|PageUp|PageDown|Tab)$/;

/**
 * Whether Dash takes a key, and what it runs. A strong chord (a modifier or
 * an F-key) is Dash's before any widget, so it is resolved in the capture
 * phase; a weak one (Escape) is the widget's first, resolved in bubble. The
 * first candidate, in registration order, that matches and applies in the
 * focused pane decides; an inert one leaves the key alone. A key the focused
 * pane's widget owns is its own either way: for Escape, something open there
 * (a hover, a popup) closes first, and only the next Escape steps back.
 */
export function resolveKey(
  e: KeyEventLike,
  phase: 'capture' | 'bubble',
  ctx: KeyContext,
  candidates: readonly Candidate[],
): KeyVerdict {
  if (ctx.suspended) return LEAVE;
  const strong = e.metaKey || e.ctrlKey || e.altKey || F_KEY.test(e.key);
  if (phase !== (strong ? 'capture' : 'bubble')) return LEAVE;
  const inTerminal = ctx.pane !== null && TERMINALS.includes(ctx.pane.kind);
  const leave = strong
    ? leftToWidget(e, ctx, inTerminal)
    : ctx.paneOwns || e.defaultPrevented || ctx.typing || inTerminal;
  if (leave) {
    return LEAVE;
  }
  // The first command bound here for this pane decides, active or not: a
  // chord falling through to another command whenever the first is inert would
  // mean different things in the same pane depending on state.
  const hit = candidates.find(
    (c) =>
      (!c.command.panes || (ctx.pane !== null && c.command.panes.includes(ctx.pane.kind))) &&
      c.chords.some((chord) => matchesChord(e, chord, ctx.os)),
  );
  if (!hit?.handler) return LEAVE;
  return { take: true, run: e.repeat ? null : hit.handler };
}

function leftToWidget(e: KeyEventLike, ctx: KeyContext, inTerminal: boolean): boolean {
  if (ctx.paneOwns) return true;
  // Bare Ctrl chords are the terminal's control codes and a text field's editing keys.
  const bareCtrl =
    e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && !CTRL_SAFE_KEYS.test(e.key);
  if (bareCtrl && (inTerminal || ctx.typing)) return true;
  // Windows reports AltGr as Ctrl+Alt: in a field it types a character.
  return ctx.os === 'win32' && e.ctrlKey && e.altKey && e.key.length === 1 && ctx.typing;
}
