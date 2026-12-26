import type { Stretch } from './message';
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
      /** What stands in Claude Code's own message box: what an interrupt gave back, or was taken back from the queue. */
      draft: string;
      /** The stretches of it that were pasted. */
      pasted: readonly Stretch[];
    }
  /** `rev` names the panel to an action, so one meant for another is refused. */
  | { kind: 'panel'; rev: number; panel: Panel; outcome: AnswerOutcome | null };

/** What the last answer did to a panel that stayed open: its options changed, it was the choice already, or nothing came of it. */
export type AnswerOutcome = 'changed' | 'already' | 'nothing';

/** What the person does with an open panel. */
export type PanelAction =
  | { do: 'pick'; keys: string[]; note?: string }
  | { do: 'enter'; text: string }
  | { do: 'cancel' }
  /** A key of theirs, on a panel worked with keys. */
  | { do: 'press'; chord: string }
  | { do: 'type'; text: string };
