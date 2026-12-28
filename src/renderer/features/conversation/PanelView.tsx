import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import type { AnswerOutcome, PanelAction } from '@shared/conversation/dock';
import { hintedChords, type Panel } from '@shared/conversation/panel';
import { useKeptFocus, useOpenedFocus, useSettledKeys } from '@renderer/ui/hooks';
import { Fade } from '@renderer/ui/primitives';
import { BackgroundTasks } from './BackgroundTasks';
import { focusDock, takesKeys } from './dockFocus';
import { actOn } from './dockStore';
import { draftIn, useDrafts } from './draftStore';
import { KeyedPanel } from './KeyedPanel';
import { OneOption } from './OneOption';
import type { PanelProps } from './PanelFooter';
import { PanelHead } from './PanelHead';
import { panelKind, type PanelKind } from './panelKind';
import { PanelTabs } from './PanelTabs';
import { PanelText } from './PanelText';
import { PermissionAsked } from './PermissionAsked';
import { QuestionAsked } from './QuestionAsked';
import { QuestionSteps } from './QuestionSteps';
import { Reading } from './Reading';
import { SettingOptions } from './SettingOptions';
import { SeveralOptions } from './SeveralOptions';
import { TextAnswer } from './TextAnswer';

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
  const hasDraft = useDrafts((s) => {
    const { message, files } = draftIn(s, taskId);
    return !!message.text.trim() || files.length > 0;
  });
  const section = useRef<HTMLElement>(null);
  const send = (action: PanelAction) => actOn(taskId, rev, action);
  const run = (work: () => Promise<boolean>) => {
    // The browser drops the focus of a button that is disabled, telling nobody.
    const at = document.activeElement;
    // A list's rows are only marked as off, and keep it.
    const isLosing = section.current?.contains(at) && !takesKeys(at);
    if (isLosing) focusDock(section.current);
    setActing(true);
    void work().then(() => setActing(false));
  };
  const act = (action: PanelAction) => run(() => send(action));
  // What the person opened themselves, from wherever in the pane.
  useOpenedFocus(section, !panel.isPrompt, focusDock);
  const keepsFocus = useKeptFocus(section, panel, focusDock);
  const kind = panelKind(panel);
  const { head, saysItself } = kind;
  const showsOutcome = outcome && !acting && (!saysItself || outcome === 'nothing');
  const steps = panel.asks?.kind === 'questions' ? panel.asks.steps : [];
  const hasTabs = panel.tabs.length > 1 && !panel.settings;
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
    const chord = ctrlChord(e);
    if (chord && hintedChords(panel).some((hint) => hint.chord === chord)) {
      e.preventDefault();
      if (!disabled) press(chord);
      return;
    }
    if (e.key !== 'Tab' || !hasTabs || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    showTab((shownTab + (e.shiftKey ? length - 1 : 1)) % length);
  };
  const disabled = acting || nextTab !== null || !settled;
  const press = (chord: string) => act({ do: 'press', chord });
  const props = { taskId, rev, panel, act, send, run, outcome, disabled };
  return (
    <section
      ref={section}
      aria-label="Claude Code asks"
      {...keepsFocus}
      onKeyDown={onKeyDown}
      className="scrollbar-thin-hover relative mb-4 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      {steps.length > 1 && <QuestionSteps steps={steps} />}
      {head && <PanelHead panel={panel} {...head} />}
      {hasTabs && (
        <PanelTabs
          panel={panel}
          shown={shownTab}
          show={showTab}
          onEscape={() => !disabled && act({ do: 'cancel' })}
        />
      )}
      <PanelBody {...props} kind={kind} settled={settled} />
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

/** Ctrl and a letter, as a panel's hints name it: a field in the panel leaves it to the panel, as in the terminal. */
const ctrlChord = (e: KeyboardEvent): string | null =>
  e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^[a-z]$/i.test(e.key)
    ? `ctrl+${e.key.toLowerCase()}`
    : null;

/** The view of each kind of panel. */
function PanelBody({
  kind,
  settled,
  ...props
}: PanelProps & { kind: PanelKind; settled: boolean }): ReactElement {
  const { taskId, panel, send } = props;
  switch (kind.kind) {
    case 'tasks':
      return <BackgroundTasks {...props} tasks={kind.tasks} />;
    case 'reading':
      return <Reading {...props} />;
    case 'keyed':
      // Its keys go one after another: none waits for the last to be drawn. Only a form's button ends it.
      return (
        <KeyedPanel
          taskId={taskId}
          panel={panel}
          disabled={!settled}
          isAnswering={props.disabled}
          act={(action) => {
            if (action.do === 'use' && action.item.kind === 'choice') props.act(action);
            else void send(action);
          }}
        />
      );
    case 'settings':
      return <SettingOptions {...props} />;
    case 'question': {
      const { questions, title } = kind;
      return (
        <QuestionAsked key={questions.question} {...props} questions={questions} title={title} />
      );
    }
    case 'leave':
      return (
        <>
          <PermissionAsked taskId={taskId} panel={panel} leave={kind.leave} />
          <Options {...props} isSeveral={kind.isSeveral} />
        </>
      );
    case 'text':
      return (
        <>
          <PanelText taskId={taskId} items={kind.above} />
          <TextAnswer {...props} initial={kind.initial} />
        </>
      );
    case 'options':
      return (
        <>
          <PanelText taskId={taskId} items={kind.above} />
          <Options {...props} isSeveral={kind.isSeveral} />
        </>
      );
  }
}

const Options = ({ isSeveral, ...props }: PanelProps & { isSeveral: boolean }) =>
  isSeveral ? <SeveralOptions {...props} /> : <OneOption {...props} />;
