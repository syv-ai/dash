import type { Panel, PanelItem } from '@shared/conversation/panel';
import { nameOf, stopsIn } from '@shared/conversation/keyedStops';
import type { PanelAction } from '@shared/conversation/dock';
import { OptionButton } from '@renderer/ui/components';
import { Button, Slider } from '@renderer/ui/primitives';
import { PanelText } from './PanelText';

type ItemOf<K extends PanelItem['kind']> = Extract<PanelItem, { kind: K }>;

interface ItemsProps {
  taskId: string;
  panel: Panel;
  disabled: boolean;
  /** An answer by one of the buttons is on its way, and would only have another refused. */
  isAnswering: boolean;
  act: (action: PanelAction) => void;
}

/** What a panel worked with keys holds; the keyboard is where Claude Code has it. */
export function KeyedItems({ taskId, panel, disabled, isAnswering, act }: ItemsProps) {
  const { items } = panel;
  const { stops, at } = stopsIn(panel);
  // What a row opens has its switch too, and says what else can be done with it.
  const opens = panel.hints.some(({ does }) => does === 'open');
  const isAt = (item: PanelItem) => at !== null && stops[at] === item;
  const use = (item: (typeof stops)[number], chord: string, label?: string) =>
    act({ do: 'use', item: nameOf(stops, item, label), chord });

  const draw = (item: PanelItem, i: number) => {
    switch (item.kind) {
      case 'row':
        return (
          <KeyedRow
            key={i}
            isAt={isAt(item)}
            disabled={disabled}
            onPress={() => use(item, opens ? 'enter' : 'space')}
          >
            <RowWords row={item} />
          </KeyedRow>
        );
      case 'field':
        return (
          <KeyedRow
            key={i}
            isAt={isAt(item)}
            disabled={disabled}
            detail={item.required && item.holds === 'nothing' ? 'required' : item.value}
            // → opens the values of one that isn't flipped, and does nothing where it has none.
            onPress={() => use(item, item.holds === 'yesNo' ? 'space' : '→')}
          >
            {item.label}
          </KeyedRow>
        );
      case 'quote':
        // In a form it says what the field above it is for; elsewhere it is what is asked about.
        return panel.input.kind === 'form' ? (
          <p key={i} className="type-caption px-2.5">
            {item.text}
          </p>
        ) : (
          <PanelText key={i} taskId={taskId} items={[item]} />
        );
      case 'fieldOption':
        return (
          <KeyedRow
            key={i}
            isAt={isAt(item)}
            disabled={disabled}
            detail={item.checked ? 'chosen' : null}
            onPress={() => use(item, 'space')}
          >
            <span className="pl-4">{item.label}</span>
          </KeyedRow>
        );
      case 'search':
        return (
          <KeyedRow
            key={i}
            isAt={isAt(item)}
            disabled={disabled}
            onPress={() => act({ do: 'press', chord: '/' })}
          >
            {item.value || <span className="text-ink-3">{item.placeholder ?? 'Search'}</span>}
          </KeyedRow>
        );
      case 'slider':
        return <SliderItem key={i} slider={item} disabled={disabled} act={act} />;
      case 'choice':
        return (
          <ChoiceItem
            key={i}
            choice={item}
            disabled={disabled || isAnswering}
            choose={(label) => use(item, 'enter', label)}
          />
        );
      case 'more':
        return (
          <p key={i} className="type-caption px-2.5">
            {item.count} more {item.where}
          </p>
        );
      default:
        return <PanelText key={i} taskId={taskId} items={[item]} />;
    }
  };
  return (
    <div className="scrollbar-thin-hover flex min-h-0 flex-col gap-1 overflow-y-auto">
      {items.map(draw)}
    </div>
  );
}

const keepInView = (row: HTMLElement | null) => row?.scrollIntoView({ block: 'nearest' });

function KeyedRow({
  isAt,
  disabled,
  detail,
  onPress,
  children,
}: {
  isAt: boolean;
  disabled: boolean;
  detail?: string | null;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <OptionButton
      ref={isAt ? keepInView : undefined}
      isCurrent={isAt}
      // The keyboard is in the panel's field, and Claude Code says which row it is on.
      tabIndex={-1}
      disabled={disabled}
      detail={detail}
      onClick={onPress}
    >
      {children}
    </OptionButton>
  );
}

/** Stands before a row and says nothing. */
const BULLET = '●';

/** What a row's state is, in words. */
function stateWords({ state, isChecked }: ItemOf<'row'>): string {
  if (isChecked !== undefined) return isChecked ? 'selected' : '';
  return state === BULLET ? '' : state;
}

function RowWords({ row }: { row: ItemOf<'row'> }) {
  const { name, about } = row;
  return (
    <span className="flex items-baseline gap-2.5">
      <span className="min-w-0 flex-1">
        {name}
        {about && <span className="type-caption block">{about}</span>}
      </span>
      <span className="type-caption shrink-0">{stateWords(row)}</span>
    </span>
  );
}

function SliderItem({
  slider: { label, value, at, of },
  disabled,
  act,
}: {
  slider: ItemOf<'slider'>;
  disabled: boolean;
  act: (action: PanelAction) => void;
}) {
  return (
    <div className="flex flex-col gap-2 py-1">
      <p className="flex items-baseline justify-between gap-3">
        <span className="type-label">{label}</span>
        <span className="type-heading">{value}</span>
      </p>
      {at !== null && of !== null && (
        <Slider
          aria-label={label ?? 'Value'}
          min={1}
          max={of}
          value={at}
          disabled={disabled}
          onValueChange={(to) => to !== at && act({ do: 'slide', to })}
        />
      )}
    </div>
  );
}

function ChoiceItem({
  choice: { options },
  disabled,
  choose,
}: {
  choice: ItemOf<'choice'>;
  disabled: boolean;
  choose: (label: string) => void;
}) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      {options.map(({ label, selected }) => (
        <Button
          key={label}
          variant={selected ? 'primary' : 'secondary'}
          size="sm"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => choose(label)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
