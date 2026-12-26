import { useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { AnswerOutcome, PanelAction } from '@shared/dock';
import { hintedChords, isChat, isKeyed, takesNote, type Panel } from '@shared/panel';
import { CheckboxField, OptionButton, StatusDot } from '@renderer/ui/components';
import { useSettledKeys } from '@renderer/ui/hooks';
import { Button, Fade, Textarea } from '@renderer/ui/primitives';
import { actOn, useDocks } from './dockStore';
import { HintButtons } from './HintButtons';
import { CHOSEN, focusDock, TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { KeyedPanel } from './KeyedPanel';
import { LinkedText } from './LinkedText';
import { optionsOf, passagesOf, type OptionItem } from './panelBody';

/** As many options as show in full beside any text, a permission prompt's among them. */
const FEW_OPTIONS = 5;

interface PanelProps {
  panel: Panel;
  /** An answer is on its way, or it would come too soon after the panel did. */
  disabled: boolean;
  act: (action: PanelAction) => void;
  /** As `act`, and says whether it was done. */
  send: (action: PanelAction) => Promise<boolean>;
  outcome: AnswerOutcome | null;
}

const OUTCOMES: Readonly<Record<AnswerOutcome, string>> = {
  changed: 'Claude Code took that. Close this when you are done.',
  already: 'That was the choice already.',
  nothing: "Nothing came of that. Pick again, or use one of the panel's own keys.",
};

/** What Claude Code asks, or the panel a command opened, with its answers as controls. */
export function PanelView({
  taskId,
  rev,
  panel,
  outcome,
}: {
  taskId: string;
  rev: number;
  panel: Panel;
  outcome: AnswerOutcome | null;
}) {
  const [acting, setActing] = useState(false);
  const settled = useSettledKeys();
  const hasDraft = useDocks((s) => !!s.drafts[taskId]?.trim());
  const section = useRef<HTMLElement>(null);
  const send = async (action: PanelAction) => {
    // The browser drops the focus of a button that is disabled, telling nobody.
    if (section.current?.contains(document.activeElement)) focusDock(section.current);
    setActing(true);
    const isDone = await actOn(taskId, rev, action);
    setActing(false);
    return isDone;
  };
  const act = (action: PanelAction) => void send(action);
  // In a list any key may change a row, which shows; only one without effect needs saying.
  const showsOutcome = outcome && !acting && (!isKeyed(panel) || outcome === 'nothing');
  const props = { panel, act, send, outcome, disabled: acting || !settled };
  return (
    <section
      ref={section}
      aria-label="Claude Code asks"
      className="scrollbar-thin-hover relative mb-4 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      <header className="flex items-center gap-2">
        {!isReading(panel) && !isChat(panel) && <StatusDot state="needs" />}
        <h3 className="type-heading min-w-0 flex-1 wrap-anywhere">{panel.title}</h3>
        {panel.from && <span className="type-caption shrink-0">from {panel.from}</span>}
      </header>
      {panel.tabs.length > 0 && !isKeyed(panel) && (
        <p className="type-caption">
          {panel.tabs.map(({ name, selected }) => (selected ? `[${name}]` : name)).join('  ')}
        </p>
      )}
      {isReading(panel) ? (
        <Reading {...props} />
      ) : isKeyed(panel) ? (
        // Its keys go one after another: none waits for the last to be drawn.
        <KeyedPanel
          panel={panel}
          disabled={!settled}
          act={(action) => void actOn(taskId, rev, action)}
        />
      ) : (
        <>
          <PanelText panel={panel} />
          <Answers {...props} />
        </>
      )}
      {showsOutcome && (
        <Fade key={outcome} className="shrink-0">
          <p role="status" className="type-caption">
            {OUTCOMES[outcome]}
          </p>
        </Fade>
      )}
      {hasDraft && <p className="type-caption">Your unsent message is kept.</p>}
    </section>
  );
}

/** Whether there is only something to read, all of it on screen. */
const isReading = ({ fidelity, input, tabs }: Panel) =>
  fidelity === 'parsed' && input.kind === 'read' && tabs.length === 0;

/** How far an arrow key scrolls what is read. */
const SCROLLED: Readonly<Record<string, number>> = { ArrowDown: 40, ArrowUp: -40 };

/** What a command has to say (the answer to `/btw`), closed by Enter or Escape; its other keys are buttons. */
function Reading({ panel, disabled, act }: PanelProps) {
  const text = useRef<HTMLDivElement>(null);
  // `browse` goes to the answers of earlier questions, and the screen doesn't say to which.
  const hints = hintedChords(panel).filter(({ action }) => !['close', 'browse'].includes(action));
  const close = () => {
    if (!disabled) act({ do: 'cancel' });
  };
  const press = (chord: string) => act({ do: 'press', chord });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const hint = hints.find(({ chord }) => chord === e.key);
    if (e.key === 'Escape') close();
    else if (e.key in SCROLLED) text.current?.scrollBy({ top: SCROLLED[e.key] });
    else if (hint) {
      if (!disabled) press(hint.chord);
    } else return;
    e.preventDefault();
  };
  return (
    <>
      <PanelText panel={panel} ref={text} />
      <div className="flex shrink-0 items-end gap-2" onKeyDown={onKeyDown}>
        <HintButtons hints={hints} disabled={disabled} press={press} />
        <Button {...TAKES_KEYS} variant="ghost" size="sm" className="ml-auto" onClick={close}>
          Close
        </Button>
      </div>
    </>
  );
}

function PanelText({ panel, ref }: { panel: Panel; ref?: Ref<HTMLDivElement> }) {
  const passages = passagesOf(panel);
  if (!passages.length) return null;
  return (
    <div
      ref={ref}
      className="scrollbar-thin-hover flex min-h-0 flex-col gap-2 overflow-y-auto select-text"
    >
      {passages.map(({ quoted, text }, i) =>
        quoted ? (
          <pre
            key={i}
            className="rounded-lg bg-ground px-3 py-2 font-mono text-sm whitespace-pre-wrap text-ink-2 wrap-anywhere"
          >
            {text}
          </pre>
        ) : (
          <p key={i} className="type-body whitespace-pre-wrap wrap-anywhere">
            <LinkedText text={text} />
          </p>
        ),
      )}
    </div>
  );
}

function Answers(props: PanelProps) {
  const { input } = props.panel;
  if (isChat(props.panel)) return <Chat {...props} />;
  if (input.kind === 'text') return <TextAnswer {...props} initial={input.value} />;
  if (input.kind === 'number' && input.several) return <SeveralOptions {...props} />;
  return <OneOption {...props} />;
}

function OneOption({ panel, disabled, act, outcome }: PanelProps) {
  const [note, setNote] = useState('');
  const options = optionsOf(panel);
  const pick = (key: string) => act({ do: 'pick', keys: [key], note: note.trim() || undefined });
  const hints = hintedChords(panel);
  const press = (chord: string) => act({ do: 'press', chord });
  const onKey = (pressed: string) => {
    const option = options.find(({ key, disabled: off }) => key === pressed && !off);
    if (option && !disabled) pick(option.key);
    // Up and down move among the options here; the other two are the panel's own, for its tabs.
    const sideways = hints.find(({ chord }) => chord === SIDEWAYS[pressed]);
    if (sideways && !disabled) press(sideways.chord);
    return !!option || !!sideways;
  };
  return (
    <KeyArea
      long={options.length > FEW_OPTIONS}
      onKey={onKey}
      onEscape={() => !disabled && act({ do: 'cancel' })}
    >
      {/* Room at its edges for a focused option's ring, which scrolling would cut off. */}
      <div
        {...TAKES_KEYS}
        className="scrollbar-thin-hover -m-1 flex min-h-0 flex-col gap-1 overflow-y-auto p-1"
      >
        {options.map((option) => (
          <OptionButton
            key={option.key}
            {...(option.selected && CHOSEN)}
            shortcut={option.key}
            disabled={disabled || option.disabled}
            onClick={() => pick(option.key)}
          >
            <OptionText option={option} />
          </OptionButton>
        ))}
      </div>
      {takesNote(panel) && (
        <Textarea
          autoGrow={{ minRows: 1, maxRows: 6 }}
          aria-label="Note to go with the answer"
          placeholder="A note to go with your answer (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <HintButtons
        // Enter alone is worth a try where a pick, which submits, came to nothing.
        hints={hints.filter(
          ({ chord, action }) =>
            !hasControl(chord, action) || (chord === 'enter' && outcome === 'nothing'),
        )}
        disabled={disabled}
        press={press}
      />
      <Footer>
        <CancelButton disabled={disabled} act={act}>
          {outcome === 'changed' || panel.hints.some(({ action }) => action === 'save and close')
            ? 'Close'
            : 'Cancel'}
        </CancelButton>
      </Footer>
    </KeyArea>
  );
}

const SIDEWAYS: Readonly<Record<string, string>> = { ArrowLeft: '←', ArrowRight: '→' };

/** Whether a hinted key has a control of its own here: Cancel, the note, the options, which submit as they are picked. */
const hasControl = (chord: string, action: string) =>
  ['esc', 'enter', '↑', '↓'].includes(chord) || action === 'amend';

function OptionText({ option: { label, description, selected } }: { option: OptionItem }) {
  return (
    <>
      {label}
      {selected && ' (current)'}
      {description && <span className="type-caption block">{description}</span>}
    </>
  );
}

function SeveralOptions({ panel, disabled, act }: PanelProps) {
  const options = optionsOf(panel);
  const [picked, setPicked] = useState(() =>
    options.filter(({ selected }) => selected).map(({ key }) => key),
  );
  const toggle = (key: string) => {
    if (disabled) return;
    setPicked(picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key]);
  };
  const submit = () => {
    if (disabled || !picked.length) return;
    // In the panel's order, whichever order they were ticked in.
    act({ do: 'pick', keys: options.map(({ key }) => key).filter((key) => picked.includes(key)) });
  };
  const onKey = (pressed: string) => {
    if (pressed === 'Enter') submit();
    const option = options.find(({ key, disabled: off }) => key === pressed && !off);
    if (option) toggle(option.key);
    return !!option || pressed === 'Enter';
  };
  return (
    <KeyArea
      long={options.length > FEW_OPTIONS}
      onKey={onKey}
      onEscape={() => !disabled && act({ do: 'cancel' })}
    >
      <div
        {...TAKES_KEYS}
        className="scrollbar-thin-hover -m-1 flex min-h-0 flex-col gap-2 overflow-y-auto p-1"
      >
        {options.map((option) => (
          <CheckboxField
            key={option.key}
            checked={picked.includes(option.key)}
            disabled={option.disabled}
            onCheckedChange={() => toggle(option.key)}
            label={<OptionText option={option} />}
          />
        ))}
      </div>
      <Footer>
        <CancelButton disabled={disabled} act={act} />
        <Button size="sm" disabled={disabled || !picked.length} onClick={submit}>
          Submit
        </Button>
      </Footer>
    </KeyArea>
  );
}

function TextAnswer({ disabled, act, initial }: PanelProps & { initial: string }) {
  const [text, setText] = useState(initial);
  const submit = () => {
    if (!disabled && text.trim()) act({ do: 'enter', text });
  };
  return (
    <>
      <Textarea
        {...TAKES_KEYS}
        autoGrow={{ minRows: 2, maxRows: 10 }}
        aria-label="Your answer"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' && !disabled) act({ do: 'cancel' });
          else if (e.key === 'Enter' && !e.shiftKey) submit();
          else return;
          e.preventDefault();
        }}
      />
      <Footer>
        <CancelButton disabled={disabled} act={act}>
          Back
        </CancelButton>
        <Button size="sm" disabled={disabled || !text.trim()} onClick={submit}>
          Submit
        </Button>
      </Footer>
    </>
  );
}

/** What a chat's keys do that its panel here does itself, or that Dash's message box has no part in. */
const CHAT_CONTROLS = ['close', 'go back', 'stop', 'send to the main prompt'];

/** A chat beside the conversation (`/btw`): each question is answered over the field, which stays for the next. */
function Chat({ panel, disabled, act, send }: PanelProps) {
  const [text, setText] = useState(panel.input.kind === 'text' ? panel.input.value : '');
  const ask = async () => {
    if (disabled || !text.trim()) return;
    setText('');
    const isAsked = await send({ do: 'enter', text });
    // Not taken: it is there to send again, unless another was begun.
    if (!isAsked) setText((begun) => begun || text);
  };
  const hints = hintedChords(panel);
  // Escape only stops an answer that is still being written, as in the terminal.
  const closing = hints.find(({ action }) => action === 'close');
  const escape = () => {
    if (!disabled) act({ do: 'cancel' });
  };
  return (
    <>
      <Textarea
        {...TAKES_KEYS}
        autoGrow={{ minRows: 1, maxRows: 6 }}
        aria-label="Ask in the side chat"
        placeholder="Ask more"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') escape();
          else if (e.key === 'Enter' && !e.shiftKey) void ask();
          else return;
          e.preventDefault();
        }}
      />
      <div className="flex shrink-0 items-end gap-2">
        <HintButtons
          hints={hints.filter(({ action }) => !CHAT_CONTROLS.includes(action))}
          disabled={disabled}
          press={(chord) => act({ do: 'press', chord })}
        />
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={disabled}
          onClick={() => act(closing ? { do: 'press', chord: closing.chord } : { do: 'cancel' })}
        >
          Close
        </Button>
        <Button size="sm" disabled={disabled || !text.trim()} onClick={() => void ask()}>
          Ask
        </Button>
      </div>
    </>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex shrink-0 justify-end gap-2"
      // Enter on one of its buttons presses that, not what Enter does on the answers.
      onKeyDown={(e) => e.key === 'Enter' && e.stopPropagation()}
    >
      {children}
    </div>
  );
}

function CancelButton({
  disabled,
  act,
  children = 'Cancel',
}: Pick<PanelProps, 'disabled' | 'act'> & { children?: ReactNode }) {
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={() => act({ do: 'cancel' })}>
      {children}
    </Button>
  );
}
