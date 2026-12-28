import { useRef, type KeyboardEvent } from 'react';
import { Button } from '@renderer/ui/primitives';
import { focusTab, TAKES_KEYS } from './dockFocus';
import { HintButtons } from './HintButtons';
import { hintsBesideTabs } from './panelBody';
import type { PanelProps } from './PanelFooter';
import { PanelText } from './PanelText';
import { ScriptShown } from './ScriptShown';

/** How far an arrow key scrolls what is read. */
const SCROLLED: Readonly<Record<string, number>> = { ArrowDown: 40, ArrowUp: -40 };

/** What a command has to say (the answer to `/btw`), closed by Enter or Escape; its other keys are buttons. */
export function Reading({ taskId, panel, disabled, act }: PanelProps) {
  const text = useRef<HTMLDivElement>(null);
  // `browse` goes to the answers of earlier questions, and the screen doesn't say to which.
  const hints = hintsBesideTabs(panel).filter(({ does }) => does !== 'close' && does !== 'browse');
  const close = () => {
    if (!disabled) act({ do: 'cancel' });
  };
  const press = (chord: string) => act({ do: 'press', chord });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const pressed = e.key === 'ArrowLeft' ? '←' : e.key;
    const hint = hints.find(({ chord }) => chord === pressed);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowUp' && !text.current?.scrollTop && focusTab(e.currentTarget)) {
      // Read up to its top: the tabs stand over it.
    } else if (e.key in SCROLLED) text.current?.scrollBy({ top: SCROLLED[e.key] });
    else if (hint) {
      if (!disabled) press(hint.chord);
    } else return;
    e.preventDefault();
  };
  return (
    <>
      {panel.script ? (
        <ScriptShown script={panel.script} ref={text} />
      ) : (
        <PanelText taskId={taskId} items={panel.items} ref={text} />
      )}
      <div className="flex shrink-0 items-end gap-2" onKeyDown={onKeyDown}>
        <HintButtons hints={hints} disabled={disabled} press={press} />
        <Button {...TAKES_KEYS} variant="ghost" size="sm" className="ml-auto" onClick={close}>
          Close
        </Button>
      </div>
    </>
  );
}
