import type { ReactNode } from 'react';
import type { AnswerOutcome, PanelAction } from '@shared/conversation/dock';
import type { Panel } from '@shared/conversation/panel';
import { Button } from '@renderer/ui/primitives';

/** What the views of a panel's answers take. */
export interface PanelProps {
  taskId: string;
  panel: Panel;
  /** An answer is on its way, or it would come too soon after the panel did. */
  disabled: boolean;
  /** Does it, the answers off meanwhile and the keyboard back on them. */
  act: (action: PanelAction) => void;
  /** Does what takes more than one action, the same way. */
  run: (work: () => Promise<boolean>) => void;
  /** Does it in the background, for what the person goes on typing in. */
  send: (action: PanelAction) => Promise<boolean>;
  outcome: AnswerOutcome | null;
}

export function PanelFooter({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex shrink-0 items-end justify-end gap-2"
      // Enter on one of its buttons presses that, not what Enter does on the answers.
      onKeyDown={(e) => e.key === 'Enter' && e.stopPropagation()}
    >
      {children}
    </div>
  );
}

/** Whether Escape goes back to the panel this one was opened from. */
export const goesBack = ({ hints }: Panel): boolean =>
  hints.some(({ chord, action }) => chord === 'esc' && action === 'go back');

/** What Escape does to the panel, in a word. */
function leaveWord(panel: Panel, outcome: AnswerOutcome | null): string {
  if (goesBack(panel)) return 'Back';
  const closes = panel.hints.some(({ action }) => ['close', 'save and close'].includes(action));
  return closes || outcome === 'changed' ? 'Close' : 'Cancel';
}

/** Escape as a button, named for what it does here. */
export function LeaveButton({
  panel,
  outcome,
  disabled,
  act,
}: Pick<PanelProps, 'panel' | 'outcome' | 'disabled' | 'act'>) {
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={() => act({ do: 'cancel' })}>
      {leaveWord(panel, outcome)}
    </Button>
  );
}
