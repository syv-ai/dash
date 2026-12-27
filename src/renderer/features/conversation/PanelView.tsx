import { useRef, useState, type KeyboardEvent } from 'react';
import type { AnswerOutcome, PanelAction } from '@shared/dock';
import { hintedChords, isKeyed, type Panel } from '@shared/panel';
import { CheckboxField, Segmented, StatusDot } from '@renderer/ui/components';
import { useKeptFocus, useSettledKeys } from '@renderer/ui/hooks';
import { Button, Fade, Textarea } from '@renderer/ui/primitives';
import { actOn, useDocks } from './dockStore';
import { HintButtons } from './HintButtons';
import { focusDock, TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { KeyedPanel } from './KeyedPanel';
import { FEW_OPTIONS, OneOption } from './OneOption';
import { OptionText } from './OptionText';
import { aroundOptions, optionsOf } from './panelBody';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelCaption, PanelText } from './PanelText';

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
  const send = (action: PanelAction) => actOn(taskId, rev, action);
  const act = (action: PanelAction) => {
    // The browser drops the focus of a button that is disabled, telling nobody.
    if (section.current?.contains(document.activeElement)) focusDock(section.current);
    setActing(true);
    void send(action).then(() => setActing(false));
  };
  const keepsFocus = useKeptFocus(section, panel, focusDock);
  // In a list any key may change a row, which shows; only one without effect needs saying.
  const showsOutcome = outcome && !acting && (!isKeyed(panel) || outcome === 'nothing');
  const props = { taskId, panel, act, send, outcome, disabled: acting || !settled };
  return (
    <section
      ref={section}
      aria-label="Claude Code asks"
      {...keepsFocus}
      className="scrollbar-thin-hover relative mb-4 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      <header className="flex items-center gap-2">
        {!isReading(panel) && <StatusDot state="needs" />}
        <h3 className="type-heading min-w-0 flex-1 wrap-anywhere">{panel.title}</h3>
        {panel.over && <span className="type-caption shrink-0">{panel.over.title}</span>}
        {panel.from && <span className="type-caption shrink-0">from {panel.from}</span>}
      </header>
      {panel.tabs.length > 0 && !isKeyed(panel) && (
        <div className="shrink-0">
          <Segmented
            size="sm"
            fullWidth={false}
            aria-label={`${panel.title}: what to show`}
            value={panel.tabs.find(({ selected }) => selected)?.name ?? null}
            options={panel.tabs.map(({ name }) => ({ value: name, label: name }))}
            onChange={(name) => name && !props.disabled && act({ do: 'tab', name })}
          />
        </div>
      )}
      {isReading(panel) ? (
        <Reading {...props} />
      ) : isKeyed(panel) ? (
        // Its keys go one after another: none waits for the last to be drawn.
        <KeyedPanel panel={panel} disabled={!settled} act={(action) => void send(action)} />
      ) : (
        <>
          <PanelText taskId={taskId} items={textAbove(panel)} />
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
function Reading({ taskId, panel, disabled, act }: PanelProps) {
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
      <PanelText taskId={taskId} items={panel.items} ref={text} />
      <div className="flex shrink-0 items-end gap-2" onKeyDown={onKeyDown}>
        <HintButtons hints={hints} disabled={disabled} press={press} />
        <Button {...TAKES_KEYS} variant="ghost" size="sm" className="ml-auto" onClick={close}>
          Close
        </Button>
      </div>
    </>
  );
}

/** What stands over the answers: all a panel says, but for what goes with the options that show. */
const textAbove = (panel: Panel) =>
  panel.input.kind === 'text' ? panel.items : aroundOptions(panel).before;

function Answers(props: PanelProps) {
  const { input } = props.panel;
  if (input.kind === 'text') return <TextAnswer {...props} initial={input.value} />;
  if (input.kind === 'number' && input.several) return <SeveralOptions {...props} />;
  return <OneOption {...props} />;
}

function SeveralOptions({ panel, disabled, act, outcome }: PanelProps) {
  const options = optionsOf(panel);
  const { list, after } = aroundOptions(panel);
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
        {list.map((item, i) =>
          item.kind === 'option' ? (
            <CheckboxField
              key={item.key}
              checked={picked.includes(item.key)}
              disabled={item.disabled}
              onCheckedChange={() => toggle(item.key)}
              label={<OptionText option={item} />}
            />
          ) : (
            <PanelCaption key={`between ${i}`} items={[item]} />
          ),
        )}
      </div>
      <PanelCaption items={after} />
      <PanelFooter>
        <LeaveButton panel={panel} outcome={outcome} disabled={disabled} act={act} />
        <Button size="sm" disabled={disabled || !picked.length} onClick={submit}>
          Submit
        </Button>
      </PanelFooter>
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
      <PanelFooter>
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => act({ do: 'cancel' })}>
          Back
        </Button>
        <Button size="sm" disabled={disabled || !text.trim()} onClick={submit}>
          Submit
        </Button>
      </PanelFooter>
    </>
  );
}
