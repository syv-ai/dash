import { aroundOptions, optionsOf } from '@shared/conversation/panelItems';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { AnswerOutcome, PanelAction } from '@shared/conversation/dock';
import { isKeyed, type AskedQuestions, type Panel } from '@shared/conversation/panel';
import { CheckboxField, StatusDot } from '@renderer/ui/components';
import { useKeptFocus, useSettledKeys } from '@renderer/ui/hooks';
import { Button, Fade, Textarea } from '@renderer/ui/primitives';
import { actOn, useDocks } from './dockStore';
import { HintButtons } from './HintButtons';
import { focusDock, focusTab, TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { KeyedPanel } from './KeyedPanel';
import { FEW_OPTIONS, OneOption } from './OneOption';
import { OptionText } from './OptionText';
import { hintsBesideTabs } from './panelBody';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelTabs } from './PanelTabs';
import { PanelCaption, PanelText } from './PanelText';
import { headOf } from './permission';
import { PermissionAsked } from './PermissionAsked';
import { QuestionSteps } from './QuestionSteps';
import { ScriptShown } from './ScriptShown';
import { SettingOptions } from './SettingOptions';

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
  const run = (work: () => Promise<boolean>) => {
    // The browser drops the focus of a button that is disabled, telling nobody.
    const at = document.activeElement;
    // A list's rows are only marked as off, and keep it.
    const isLosing = section.current?.contains(at) && !at?.closest('[data-takes-keys]');
    if (isLosing) focusDock(section.current);
    setActing(true);
    void work().then(() => setActing(false));
  };
  const act = (action: PanelAction) => run(() => send(action));
  const keepsFocus = useKeptFocus(section, panel, focusDock);
  // In a list any key may change a row, and a setting its value, which shows; only one without effect needs saying.
  const { asks, settings } = panel;
  const part = settings?.part ?? null;
  const saysItself = isKeyed(panel) || part !== null;
  const showsOutcome = outcome && !acting && (!saysItself || outcome === 'nothing');
  const leave = asks?.kind === 'leave' ? asks : null;
  const questions = asks?.kind === 'questions' ? asks : null;
  const head = leave && headOf(leave);
  const Icon = head?.icon;
  const hasTabs = panel.tabs.length > 1 && part === null;
  /** The tab on its way, shown at once: the arrows go on from it. */
  const [nextTab, setNextTab] = useState<number | null>(null);
  const shownTab = nextTab ?? panel.tabs.findIndex(({ selected }) => selected);
  const showTab = (at: number) => {
    const tab = panel.tabs[at];
    if (!tab || !settled || acting || at === shownTab) return;
    setNextTab(at);
    void send({ do: 'tab', name: tab.name }).then(() =>
      setNextTab((now) => (now === at ? null : now)),
    );
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const { length } = panel.tabs;
    if (e.key !== 'Tab' || !hasTabs || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    showTab((shownTab + (e.shiftKey ? length - 1 : 1)) % length);
  };
  const disabled = acting || nextTab !== null || !settled;
  const props = { taskId, panel, act, send, run, outcome, disabled };
  return (
    <section
      ref={section}
      aria-label="Claude Code asks"
      {...keepsFocus}
      onKeyDown={onKeyDown}
      className="scrollbar-thin-hover relative mb-4 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      {questions && questions.steps.length > 1 && <QuestionSteps steps={questions.steps} />}
      <header className="flex items-center gap-2">
        {Icon ? (
          <Icon size={14} strokeWidth={1.8} aria-hidden className="shrink-0 text-state-needs" />
        ) : (
          !isReading(panel) && <StatusDot state="needs" />
        )}
        <h3 className="type-heading min-w-0 flex-1 whitespace-pre-line wrap-anywhere">
          {head?.question ?? askedIn(questions) ?? part ?? panel.title}
        </h3>
        {panel.over && <span className="type-caption shrink-0">{panel.over.title}</span>}
        {panel.from && <span className="type-caption shrink-0">from {panel.from}</span>}
      </header>
      {panel.over?.detail && <p className="type-caption -mt-2 shrink-0">{panel.over.detail}</p>}
      {hasTabs && (
        <PanelTabs
          panel={panel}
          shown={shownTab}
          show={showTab}
          onEscape={() => !disabled && act({ do: 'cancel' })}
        />
      )}
      {isReading(panel) ? (
        <Reading {...props} />
      ) : isKeyed(panel) ? (
        // Its keys go one after another: none waits for the last to be drawn.
        <KeyedPanel
          taskId={taskId}
          panel={panel}
          disabled={!settled}
          act={(action) => void send(action)}
        />
      ) : settings?.hasSwitches ? (
        <SettingOptions {...props} />
      ) : (
        <>
          {leave && panel.input.kind !== 'text' ? (
            <PermissionAsked taskId={taskId} leave={leave} />
          ) : (
            <PanelText taskId={taskId} items={questions?.items ?? textAbove(panel)} />
          )}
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

/** The question on screen, or Dash's words for whether to send the answers. */
const askedIn = (asks: AskedQuestions | null) =>
  asks?.isReview ? 'Send these answers?' : asks?.question;

/** Whether there is only something to read, all of it on screen. */
const isReading = ({ fidelity, input, items, hints }: Panel) =>
  fidelity === 'parsed' &&
  input.kind === 'read' &&
  !items.some(({ kind }) => kind === 'more') &&
  !hints.some(({ chord }) => /[↑↓]/.test(chord));

/** How far an arrow key scrolls what is read. */
const SCROLLED: Readonly<Record<string, number>> = { ArrowDown: 40, ArrowUp: -40 };

/** What a command has to say (the answer to `/btw`), closed by Enter or Escape; its other keys are buttons. */
function Reading({ taskId, panel, disabled, act }: PanelProps) {
  const text = useRef<HTMLDivElement>(null);
  // `browse` goes to the answers of earlier questions, and the screen doesn't say to which.
  const hints = hintsBesideTabs(panel).filter(({ does }) => does !== 'close' && does !== 'browse');
  const close = () => {
    if (!disabled) act({ do: 'cancel' });
  };
  const press = (chord: string) => act({ do: 'press', chord });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const hint = hints.find(({ chord }) => chord === e.key);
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
  const area = useRef<HTMLDivElement>(null);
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
      onAbove={() => focusTab(area.current)}
      ref={area}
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
          {/* The next question, or a look at the answers before they go. */}
          {panel.asks?.kind === 'questions' ? 'Next' : 'Submit'}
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
