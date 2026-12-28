import { useState, type KeyboardEvent } from 'react';
import { ArrowUp, GitFork, Square, X } from 'lucide-react';
import type { PanelAction } from '@shared/conversation/dock';
import { hintedChords, type ChatTurn, type HintDoes, type Panel } from '@shared/conversation/panel';
import { CopyButton } from '@renderer/ui/blocks';
import { IconButton, StatusDot } from '@renderer/ui/components';
import { useOnResize } from '@renderer/ui/hooks';
import {
  Bubble,
  InputGroup,
  InputGroupAddon,
  InputGroupField,
  InputGroupSend,
  Marker,
  MarkerContent,
  Message,
  Textarea,
} from '@renderer/ui/primitives';
import { withTurns } from './chatTurns';
import { TAKES_KEYS } from './dockFocus';
import { actOn } from './dockStore';
import { LinkedText } from './LinkedText';
import { usePanelDraft } from './panelDraftStore';

/**
 * The chat `/btw` opens beside the conversation, in the message box's place: a
 * small conversation of its own, which looks like the one above it.
 */
export function SideChat({
  taskId,
  rev,
  panel,
  chat,
}: {
  taskId: string;
  rev: number;
  panel: Panel;
  chat: NonNullable<Panel['chat']>;
}) {
  const [shown, setShown] = useState(chat.turns);
  const [turns, setTurns] = useState<readonly ChatTurn[]>(chat.turns);
  // Set while rendering, React's own way for state that follows a prop.
  if (JSON.stringify(shown) !== JSON.stringify(chat.turns)) {
    setShown(chat.turns);
    setTurns(withTurns(turns, chat.turns));
  }
  const [text, setText] = usePanelDraft({ taskId, rev }, 'question', () =>
    panel.input.kind === 'text' ? panel.input.value : '',
  );
  // It is read from its end, which a new turn goes on from.
  const said = useOnResize<HTMLDivElement>((_size, { parentElement: scroller }) => {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });

  const act = (action: PanelAction) => actOn(taskId, rev, action);
  const chordFor = (wanted: HintDoes) =>
    hintedChords(panel).find(({ does }) => does === wanted)?.chord;
  const press = (chord: string) => void act({ do: 'press', chord });
  const fork = chordFor('fork');
  const isAnswering = turns.at(-1)?.answer === null;
  const lastAnswer = turns.filter(({ answer }) => answer !== null).at(-1)?.answer;

  const ask = async () => {
    if (isAnswering || !text.trim()) return;
    setText('');
    const isAsked = await act({ do: 'enter', text });
    // Not taken: it is there to send again, unless another was begun.
    if (!isAsked) setText((begun) => begun || text);
  };
  /** Escape in the chat: it stops an answer that is being written, and closes the chat otherwise. */
  const escape = () => void act({ do: 'cancel' });
  const close = () => {
    const chord = chordFor('close');
    if (chord) press(chord);
    else escape();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') escape();
    else if (e.key === 'Enter' && !e.shiftKey) void ask();
    else return;
    e.preventDefault();
  };

  return (
    <section aria-label="Side chat" className="mb-4 flex min-h-0 flex-col">
      <InputGroup>
        <header className="flex shrink-0 items-center gap-1 py-1.5 pr-2 pl-3">
          <h3 className="type-label">Side chat</h3>
          <span role="status" className="type-caption min-w-0 flex-1 truncate pl-1">
            {chat.notice ?? 'Stays out of the conversation'}
          </span>
          {lastAnswer && <CopyButton text={lastAnswer} title="Copy the answer" />}
          {fork && (
            <IconButton title="Go on in a background agent" size="sm" onClick={() => press(fork)}>
              <GitFork size={14} strokeWidth={1.8} />
            </IconButton>
          )}
          <IconButton title="Close the side chat" size="sm" onClick={close}>
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        </header>
        <div className="scrollbar-thin-hover min-h-0 overflow-y-auto">
          <div ref={said} className="flex flex-col gap-3 px-3 pt-1 pb-3 select-text">
            {turns.map((turn, i) => (
              <Turn key={i} turn={turn} />
            ))}
          </div>
        </div>
        <div className="shrink-0 border-t border-line">
          <InputGroupField>
            <Textarea
              {...TAKES_KEYS}
              variant="prose"
              autoGrow={{ minRows: 1, maxRows: 6 }}
              aria-label="Ask in the side chat"
              placeholder="Ask more"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
          </InputGroupField>
        </div>
        <InputGroupAddon>
          <span className="flex-1" />
          {isAnswering ? (
            <InputGroupSend title="Stop" onClick={escape}>
              <Square size={14} strokeWidth={1.8} />
            </InputGroupSend>
          ) : (
            <InputGroupSend title="Ask" disabled={!text.trim()} onClick={() => void ask()}>
              <ArrowUp size={14} strokeWidth={1.8} />
            </InputGroupSend>
          )}
        </InputGroupAddon>
      </InputGroup>
    </section>
  );
}

/**
 * An answer's paragraphs, its lists with the mark a list has. The screen has it
 * with its Markdown taken out, so read as Markdown it would lose what only looks
 * like some (a tag, an asterisk).
 */
const paragraphsOf = (answer: string): string[] =>
  answer.split(/\n{2,}/).map((text) => text.replace(/^( *)[-*] /gm, '$1• '));

function Turn({ turn: { question, answer } }: { turn: ChatTurn }) {
  return (
    <>
      <Message align="end">
        <Bubble variant="muted">
          <p className="whitespace-pre-wrap wrap-anywhere">{question}</p>
        </Bubble>
      </Message>
      {answer === null ? (
        <Marker role="status">
          <StatusDot state="work" />
          <MarkerContent isRunning>Answering…</MarkerContent>
        </Marker>
      ) : (
        <Message>
          <Bubble variant="ghost">
            <div className="flex animate-fade-in flex-col gap-2">
              {paragraphsOf(answer).map((text, i) => (
                <p key={i} className="whitespace-pre-wrap wrap-anywhere">
                  <LinkedText text={text} />
                </p>
              ))}
            </div>
          </Bubble>
        </Message>
      )}
    </>
  );
}
