import { aroundOptions, optionsOf, type OptionItem } from '@shared/conversation/panelItems';
import { useRef, useState, type KeyboardEvent } from 'react';
import {
  isSearchedByTyping,
  searchedFor,
  takesNote,
  type Hint,
  type Panel,
  type PanelItem,
} from '@shared/conversation/panel';
import { SearchField } from '@renderer/ui/blocks';
import { OptionButton } from '@renderer/ui/components';
import { useAskedFilter } from '@renderer/ui/hooks';
import { Textarea } from '@renderer/ui/primitives';
import { CHOSEN, focusDock, focusTab, PANEL_SEARCH, TAKES_KEYS } from './dockFocus';
import { openCopied } from './dockStore';
import { HintButtons } from './HintButtons';
import { KeyArea } from './KeyArea';
import { OptionText } from './OptionText';
import { hintsBesideTabs } from './panelBody';
import { usePanelDraft } from './panelDraftStore';
import { goesBack, LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelCaption } from './PanelText';

/** As many options as show in full beside any text, a permission prompt's among them. */
export const FEW_OPTIONS = 5;

/** The most options one key each can pick: past that, 1 may be the start of 12. */
const MOST_KEYED = 9;

/** Dash's own way to open what a menu can copy the link of: Claude Code has none. */
const OPEN_KEY = 'o';

const SIDEWAYS: Readonly<Record<string, { chord: string; by: number }>> = {
  ArrowLeft: { chord: '←', by: -1 },
  ArrowRight: { chord: '→', by: 1 },
};

/** Whether a hinted key has a control of its own here: the way out, the note, the search, the options, which submit as they are picked. */
const hasControl = ({ chord, does }: Hint) =>
  ['esc', 'enter', '↑', '↓'].includes(chord) || does === 'note' || does === 'search';

/** A panel answered with one of its options: a list to go through with the arrows, and to search where Claude Code can. */
export function OneOption({ taskId, rev, panel, disabled, act, run, send, outcome }: PanelProps) {
  const [note, setNote] = usePanelDraft({ taskId, rev }, 'note', () => '');
  /** The option the keyboard was on last, which a letter key is for. */
  const [at, setAt] = useState<string>();
  const area = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const filter = searchedFor(panel);
  const search = useAskedFilter(filter ?? '', (text) => send({ do: 'search', text }));
  const options = optionsOf(panel);
  const isOff = disabled || search.isPending;
  const isKeyedByNumber = options.length <= MOST_KEYED;
  const { list, after } = aroundOptions(panel);
  const hints = hintsBesideTabs(panel);

  const pick = ({ key, label }: OptionItem) =>
    act({ do: 'pick', keys: [key], note: note.trim() || undefined, label });
  const press = (chord: string) =>
    act({ do: 'press', chord, option: isLetter(chord) && hasOption(panel, at) ? at : undefined });

  const copies = options.find(({ copiesLink }) => copiesLink);
  const open = () => copies && run(() => openCopied(taskId, copies));

  const goSideways = (key: string): boolean => {
    const way = SIDEWAYS[key];
    if (!way) return false;
    const tab = panel.tabs[panel.tabs.findIndex(({ selected }) => selected) + way.by];
    const isHinted = hints.some(({ chord }) => chord === way.chord);
    if (isOff) return true;
    if (panel.tabs.length > 1) {
      if (tab) act({ do: 'tab', name: tab.name });
    } else if (isHinted) press(way.chord);
    else if (key === 'ArrowLeft' && goesBack(panel)) act({ do: 'cancel' });
    return true;
  };
  const onKey = (pressed: string): boolean => {
    if (pressed === OPEN_KEY && copies) {
      if (!isOff) open();
      return true;
    }
    if (pressed === '/' && filter !== null) {
      field.current?.focus();
      return true;
    }
    const isHinted = hints.some(({ chord }) => chord === pressed);
    if (isSearchedByTyping(panel) && isLetter(pressed) && !isHinted) {
      // The key goes on into the field that has the keyboard now.
      field.current?.focus();
      return false;
    }
    const option =
      isKeyedByNumber && options.find(({ key, disabled: no }) => key === pressed && !no);
    if (option) {
      if (!isOff) pick(option);
      return true;
    }
    if (hints.some(({ chord }) => chord === pressed && isLetter(chord))) {
      if (!isOff) press(pressed);
      return true;
    }
    return goSideways(pressed);
  };
  const above = () => {
    field.current?.focus();
    return !!field.current || focusTab(area.current);
  };
  const cancel = () => !disabled && act({ do: 'cancel' });

  return (
    <KeyArea
      long={options.length > FEW_OPTIONS}
      onKey={onKey}
      onEscape={cancel}
      onAbove={above}
      ref={area}
    >
      {filter !== null && (
        <PanelSearchField
          search={search}
          panel={panel}
          ref={field}
          hasOptions={options.length > 0}
          onEnter={() => {
            // To the first row, which is off until what is found stands there.
            search.askNow();
            if (options.length) focusDock(area.current);
          }}
          onAbove={() => focusTab(area.current)}
          onLeave={() => (options.length ? focusDock(area.current) : cancel())}
        />
      )}
      {options.length > 0 && (
        <div
          {...TAKES_KEYS}
          className="scrollbar-thin-hover -mx-2.5 flex min-h-0 flex-col gap-0.5 overflow-y-auto"
        >
          {copies && (
            <OptionButton shortcut={OPEN_KEY} disabled={isOff} onClick={open}>
              Open in browser
              <span className="type-caption block">Copies the link too</span>
            </OptionButton>
          )}
          {list.map((item, i) =>
            item.kind === 'option' ? (
              <OptionButton
                key={item.key}
                {...(item.selected && CHOSEN)}
                shortcut={isKeyedByNumber ? item.key : undefined}
                detail={item.detail}
                disabled={isOff || item.disabled}
                onFocus={() => setAt(item.key)}
                onClick={() => pick(item)}
              >
                <OptionText option={item} />
              </OptionButton>
            ) : (
              <Between key={`between ${i}`} item={item} />
            ),
          )}
        </div>
      )}
      <PanelCaption items={after} />
      {takesNote(panel) && (
        <Textarea
          autoGrow={{ minRows: 1, maxRows: 6 }}
          aria-label="Note to go with the answer"
          placeholder="A note to go with your answer (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <PanelFooter>
        <HintButtons
          // Enter alone is worth a try where a pick, which submits, came to nothing.
          hints={hints.filter(
            (hint) => !hasControl(hint) || (hint.chord === 'enter' && outcome === 'nothing'),
          )}
          disabled={isOff}
          press={press}
        />
        <LeaveButton panel={panel} outcome={outcome} disabled={disabled} act={act} />
      </PanelFooter>
    </KeyArea>
  );
}

const isLetter = (chord: string) => /^\p{L}$/u.test(chord);

const hasOption = (panel: Panel, key: string | undefined) =>
  optionsOf(panel).some((option) => option.key === key);

/** Words between two options, in line with theirs. */
function Between({ item }: { item: PanelItem }) {
  return (
    <div className="px-2.5 py-1">
      <PanelCaption items={[item]} />
    </div>
  );
}

function PanelSearchField({
  search: { text, setText, isPending },
  panel,
  hasOptions,
  onEnter,
  onAbove,
  onLeave,
  ref,
}: {
  search: ReturnType<typeof useAskedFilter>;
  panel: Panel;
  hasOptions: boolean;
  onEnter: () => void;
  onAbove: () => void;
  onLeave: () => void;
  ref: React.Ref<HTMLInputElement>;
}) {
  const placeholder = panel.items.find((item) => item.kind === 'search')?.placeholder;
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === 'ArrowDown') onEnter();
    else if (e.key === 'ArrowUp') onAbove();
    else if (e.key === 'Escape' && text) setText('');
    else if (e.key === 'Escape') onLeave();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="-mx-2.5 shrink-0">
      <SearchField
        open
        value={text}
        onChange={setText}
        placeholder={placeholder ?? 'Search'}
        busy={isPending}
        // With nothing found there is only the search to go on from.
        inputProps={{ ref, onKeyDown, ...PANEL_SEARCH, ...(!hasOptions && TAKES_KEYS) }}
      />
    </div>
  );
}
