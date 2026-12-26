import { useState } from 'react';
import type { PanelAction } from '@shared/dock';
import { hintedChords, type Panel } from '@shared/panel';
import { Button, Input } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';
import { TAKES_KEYS } from './dockFocus';
import { HintButtons } from './HintButtons';

/** What works most panels, whether or not this one's hints say so. */
const KEYS = ['↑', '↓', '←', '→', 'enter', 'space', 'tab', 'esc'];

/** The keys the empty field passes on, as Claude Code names them. Tab still leaves it; the button types one. */
const PRESSED: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Enter: 'enter',
  Backspace: 'backspace',
  Escape: 'esc',
  ' ': 'space',
};

/**
 * A panel worked with keys, or one Dash can't read: its lines word for word,
 * the one the cursor is on marked, and its keys as buttons.
 */
export function KeyedPanel({
  panel,
  disabled,
  act,
}: {
  panel: Panel;
  disabled: boolean;
  act: (action: PanelAction) => void;
}) {
  const [text, setText] = useState('');
  const { raw, cursor, announced, fidelity } = panel;
  const press = (chord: string) => act({ do: 'press', chord });
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const chord = PRESSED[e.key];
    // Enter and Space on a button press that; the arrows are the panel's wherever the focus is.
    if (e.target instanceof HTMLButtonElement && [' ', 'Enter'].includes(e.key)) return;
    if (text ? e.key !== 'Enter' : !chord) return;
    e.preventDefault();
    if (disabled) return;
    if (!text) return press(chord!);
    act({ do: 'type', text });
    setText('');
  };
  return (
    <>
      {fidelity === 'plain' && (
        <p className="type-caption">
          Claude Code is showing something Dash doesn&apos;t know yet. This is what it says.
        </p>
      )}
      <pre
        aria-label="What Claude Code shows"
        className="scrollbar-thin-hover min-h-0 overflow-y-auto rounded-lg bg-ground py-2 font-mono text-sm text-ink-2 select-text"
      >
        {raw.map((line, i) => (
          <div
            key={i}
            className={cn(
              'px-3 whitespace-pre-wrap wrap-anywhere',
              i === cursor && 'bg-select text-ink',
            )}
          >
            {line}
          </div>
        ))}
      </pre>
      {announced.length > 0 && <p className="type-caption">{announced.join(' · ')}</p>}
      <div className="flex shrink-0 flex-col gap-3" onKeyDown={onKeyDown}>
        <HintButtons hints={hintedChords(panel)} disabled={disabled} press={press} />
        <div className="flex flex-wrap items-center gap-1">
          <Input
            {...TAKES_KEYS}
            className="min-w-40 flex-1"
            aria-label="Text to type into the panel"
            placeholder="Its keys, or text and Enter"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {KEYS.map((key) => (
            <Button
              key={key}
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => press(key)}
            >
              {key}
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}
