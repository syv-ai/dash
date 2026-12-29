import type { Stretch } from '../message';
import type { StopName } from './keyedStops';
import type { Panel } from './panel';

/** What the foot of a conversation is: the message box, or what Claude Code asks. */
export type Dock =
  /** Its session is being started or attached to. */
  | { kind: 'starting' }
  /** Its session still runs as the terminal shows it, until its turn ends. */
  | { kind: 'switching' }
  /** No session to talk to; `problem` is why, where something failed. */
  | { kind: 'detached'; problem: string | null }
  | {
      kind: 'compose';
      busy: boolean;
      /** Messages wait for the turn to take them, and can still be taken back. */
      queued: boolean;
      /** The permission mode as Claude Code words it ("plan mode"). */
      mode: string | null;
      /** A permission prompt is on its way and can't be answered yet. */
      promptComing: boolean;
      /** What a mod's open pane says, line by line; null while none is open. */
      pane: readonly string[] | null;
      /** What Claude Code gave back in its own message box (after an interrupt, from the queue), until Dash has emptied that. */
      draft: string;
      /** The stretches of it that were pasted. */
      pasted: readonly Stretch[];
    }
  /** `rev` names the panel to an action, so one meant for another is refused. */
  | { kind: 'panel'; rev: number; panel: Panel; outcome: AnswerOutcome | null };

/** The Claude Code a session runs. */
export interface SessionVersion {
  /** `M.m.p`, or `unknown`. */
  version: string;
  /** The one Dash's reading of its screens was last checked with. */
  checked: string;
  /** It is newer than that. */
  isUntested: boolean;
}

/** What the last answer did to a panel that stayed open: its options changed, it was the choice already, or nothing came of it. */
export type AnswerOutcome = 'changed' | 'already' | 'nothing';

/** What the person does with an open panel. */
export type PanelAction =
  /**
   * `label` is the option's, where the key alone may be another's by then: a list
   * that is searched. `own` is the answer to a question in the person's own words,
   * for the option among `keys` that asks for it.
   */
  | { do: 'pick'; keys: string[]; note?: string; label?: string; own?: string }
  /** Show a task of the list of them, past the menu Claude Code has for it. */
  | { do: 'open'; key: string; label: string }
  | { do: 'enter'; text: string }
  | { do: 'cancel' }
  /** Show another of the panel's tabs. */
  | { do: 'tab'; name: string }
  /** Filter a list; all of it for an empty text. */
  | { do: 'search'; text: string }
  /** A key the panel takes; `option` is the key of the option it is for, where it may be for one. */
  | { do: 'press'; chord: string; option?: string }
  /** Go to an item of a panel worked with keys, wherever its keyboard is by then, and press a key there. */
  | { do: 'use'; item: StopName; chord: string }
  /** Move the slider to its `to`th value. */
  | { do: 'slide'; to: number }
  | { do: 'type'; text: string };
