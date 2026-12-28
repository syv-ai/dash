import { useRef, type ReactNode } from 'react';
import type { PanelAction } from '@shared/conversation/dock';
import { hintedChords, type Hint, type Panel } from '@shared/conversation/panel';
import { Button, Input } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';
import { TAKES_KEYS } from './dockFocus';
import { HintButtons } from './HintButtons';
import { KeyedItems } from './KeyedItems';
import { PanelFooter } from './PanelFooter';
import { ReportScreen } from './ReportScreen';

/** The keys passed on, as Claude Code names them. */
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

/** Keys with a control of their own here, or that go without saying. */
const NEEDS_NO_BUTTON = /^(?:[↑↓←→/]|esc|enter|space|tab|backspace)$/;

const isNamed = ({ chord }: Hint) => !NEEDS_NO_BUTTON.test(chord);

/**
 * A panel worked with keys: what it holds, drawn as Dash's own, a press on it
 * sent as the keys that do the same. One Dash can't read shows word for word.
 */
export function KeyedPanel({
  taskId,
  panel,
  disabled,
  isAnswering,
  act,
}: {
  taskId: string;
  panel: Panel;
  disabled: boolean;
  /** An answer by a form's button is on its way. */
  isAnswering: boolean;
  act: (action: PanelAction) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const actHere = (action: PanelAction) => {
    act(action);
    field.current?.focus();
  };
  const press = (chord: string) => actHere({ do: 'press', chord });
  const hints = hintedChords(panel).filter(isNamed);
  const applies = panel.hints.find(({ chord }) => chord === 'enter');
  return (
    <>
      <KeyField ref={field} disabled={disabled} act={act}>
        {panel.fidelity === 'plain' ? (
          <Verbatim panel={panel} />
        ) : (
          <KeyedItems
            taskId={taskId}
            panel={panel}
            disabled={disabled}
            isAnswering={isAnswering}
            act={actHere}
          />
        )}
      </KeyField>
      {panel.fidelity === 'plain' && panel.announced.length > 0 && (
        <p className="type-caption">{panel.announced.join(' · ')}</p>
      )}
      <PanelFooter>
        {panel.fidelity === 'plain' && <ReportScreen taskId={taskId} panel={panel} />}
        <HintButtons hints={hints} disabled={disabled} press={press} />
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => press('esc')}>
          Close
        </Button>
        {applies && panel.input.kind === 'slider' && (
          <Button size="sm" disabled={disabled} onClick={() => press('enter')}>
            Apply
          </Button>
        )}
      </PanelFooter>
    </>
  );
}

/**
 * Has the keyboard for all that is in it: a field nobody sees, which text, a
 * paste and an input method can go into, each letter passed on as it comes.
 */
function KeyField({
  ref,
  disabled,
  act,
  children,
}: {
  ref: React.Ref<HTMLInputElement>;
  disabled: boolean;
  act: (action: PanelAction) => void;
  children: ReactNode;
}) {
  const type = (text: string) => text && !disabled && act({ do: 'type', text });
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const chord = PRESSED[e.key];
    if (!chord) return;
    e.preventDefault();
    if (!disabled) act({ do: 'press', chord });
  };
  return (
    <div className="relative flex min-h-0 flex-col gap-3">
      <Input
        {...TAKES_KEYS}
        ref={ref}
        className="sr-only"
        aria-label="Keys for Claude Code"
        value=""
        onChange={(e) => {
          if (!(e.nativeEvent as InputEvent).isComposing) type(e.target.value);
        }}
        onCompositionEnd={(e) => type(e.data)}
        onKeyDown={onKeyDown}
      />
      {children}
    </div>
  );
}

/** The panel's lines, the one the cursor is on marked. */
function Verbatim({ panel: { raw, cursor } }: { panel: Panel }) {
  return (
    <>
      <p className="type-caption">
        Claude Code is showing something Dash doesn&apos;t know yet. This is what it says.
      </p>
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
    </>
  );
}
