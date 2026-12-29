import type { Panel } from '@shared/conversation/panel';

/** A session's screen in screen-reader mode, as a headless terminal holds it. */
export interface Screen {
  /** Every row, top to bottom, trailing blanks cut. */
  lines: readonly string[];
  /** How wide it is: where Claude Code breaks a line that is longer. */
  cols?: number;
  /** The row it is on, and how many characters of it stand before it. */
  cursor: { x: number; y: number };
}

/** What the end of the screen is: the message box, or a prompt or panel over it. */
export type Frame = Compose | PanelFrame;

export interface PanelFrame {
  kind: 'panel';
  panel: Panel;
}

/** What a mod's pane says, over the message box. */
export interface Pane {
  lines: string[];
  /** Where the cursor is in them; null while the message box has it. */
  cursor: { line: number; x: number } | null;
}

export interface Compose {
  kind: 'compose';
  /** The text in Claude Code's own message box. */
  draft: string;
  /** What stands past the cursor there: the rest of a name or an argument's hint, which Claude Code suggests and Enter doesn't send. */
  ahead: string;
  shell: boolean;
  /** The permission mode as Claude Code words it ("plan mode"). */
  mode: string | null;
  busy: boolean;
  queued: boolean;
  /** A permission prompt is on its way and can't be answered yet. */
  promptComing: boolean;
  /** A prompt is open that takes no answer before the box is empty. */
  promptBehind: boolean;
  pane: Pane | null;
  /** Every other line since the transcript's last one: tips, suggestions. */
  notes: string[];
}
