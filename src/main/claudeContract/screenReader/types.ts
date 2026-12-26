/** A session's screen in screen-reader mode, as a headless terminal holds it. */
export interface Screen {
  /** Every row, top to bottom, trailing blanks cut. */
  lines: readonly string[];
  cursor: { x: number; y: number };
}

/** What the end of the screen is: the message box, or a prompt or panel over it. */
export type Frame = Compose | { kind: 'panel'; panel: Panel };

export interface Compose {
  kind: 'compose';
  /** The text in Claude Code's own message box. */
  draft: string;
  shell: boolean;
  /** The permission mode as Claude Code words it ("plan mode"). */
  mode: string | null;
  busy: boolean;
  queued: boolean;
  /** A permission prompt is on its way and can't be answered yet. */
  promptComing: boolean;
  /** Every other line since the transcript's last one: tips, suggestions, a mod's pane. */
  notes: string[];
}

export type PanelInput =
  | { kind: 'number'; min: number; max: number; several: boolean; typed: string }
  | { kind: 'confirm'; typed: string }
  | { kind: 'text'; value: string }
  | { kind: 'form' }
  | { kind: 'slider' }
  | { kind: 'choice' }
  | { kind: 'rows' }
  | { kind: 'read' };

export interface Panel {
  /** `plain`: how to answer it, or where it begins, wasn't recognised, so only its lines can be trusted. */
  fidelity: 'parsed' | 'plain';
  title: string;
  /** Who asks, when it isn't the main conversation ("the general-purpose agent"). */
  from: string | null;
  tabs: { name: string; selected: boolean }[];
  input: PanelInput;
  items: PanelItem[];
  hints: Hint[];
  /** What the screen reader is told after the panel: it repeats the focused item. */
  announced: string[];
  /** The panel's lines, word for word. */
  raw: string[];
}

export interface Hint {
  chord: string;
  action: string;
}

export type PanelItem =
  | { kind: 'text'; text: string }
  | { kind: 'quote'; text: string }
  | {
      kind: 'option';
      /** What to type for it. */
      key: string;
      label: string;
      description: string | null;
      selected: boolean;
      disabled: boolean;
      opens: boolean;
    }
  | { kind: 'row'; state: string; label: string; focused: boolean }
  | { kind: 'search'; value: string; focused: boolean }
  | { kind: 'more'; count: number; where: 'above' | 'below' }
  | { kind: 'slider'; label: string | null; value: string; at: number | null; of: number | null }
  | { kind: 'choice'; options: { label: string; selected: boolean }[] }
  | {
      kind: 'field';
      label: string;
      required: boolean;
      value: string;
      focused: boolean;
      /** Whether its list of values is open; null for a field without one. */
      expanded: boolean | null;
    }
  | { kind: 'fieldOption'; label: string; checked: boolean; focused: boolean };
