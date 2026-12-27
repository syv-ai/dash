import type { Panel, PanelItem } from '@shared/conversation/panel';
import { OptionButton } from '@renderer/ui/components';
import { Button, Slider } from '@renderer/ui/primitives';
import { keysTo, stopsIn } from './keyedStops';
import { PanelText } from './PanelText';

type ItemOf<K extends PanelItem['kind']> = Extract<PanelItem, { kind: K }>;

interface ItemsProps {
  taskId: string;
  panel: Panel;
  disabled: boolean;
  /** Presses keys, by their names and a space between two. */
  press: (keys: string) => void;
}

/** What a panel worked with keys holds; the keyboard is where Claude Code has it. */
export function KeyedItems({ taskId, panel, disabled, press }: ItemsProps) {
  const { items } = panel;
  const stops = stopsIn(panel);
  // What a row opens has its switch too, and says what else can be done with it.
  const opens = panel.hints.some(({ chord, action }) => chord === 'enter' && action === 'select');
  const isAt = (item: PanelItem) => stops.at !== null && stops.items[stops.at] === item;

  const draw = (item: PanelItem, i: number) => {
    const goAnd = (then: string) => press(keysTo(stops, item, then));
    switch (item.kind) {
      case 'row':
        return (
          <KeyedRow
            key={i}
            isAt={isAt(item)}
            disabled={disabled}
            onPress={() => goAnd(opens ? 'enter' : 'space')}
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
            detail={item.required && isUnset(item) ? 'required' : item.value}
            onPress={() => goAnd(YES_NO.test(item.value) ? 'space' : '→')}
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
            onPress={() => goAnd('space')}
          >
            <span className="pl-4">{item.label}</span>
          </KeyedRow>
        );
      case 'search':
        return (
          <KeyedRow key={i} isAt={isAt(item)} disabled={disabled} onPress={() => press('/')}>
            {item.value || <span className="text-ink-3">{item.placeholder ?? 'Search'}</span>}
          </KeyedRow>
        );
      case 'slider':
        return <SliderItem key={i} slider={item} disabled={disabled} press={press} />;
      case 'choice':
        return (
          <ChoiceItem
            key={i}
            choice={item}
            disabled={disabled}
            choose={(sideways) => goAnd(`${sideways} enter`.trim())}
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

const isUnset = ({ value }: ItemOf<'field'>) => !value || value === 'not set';

/** What a field that is on or off is set to; → opens the values of another, and does nothing where it has none. */
const YES_NO = /^(?:Yes|No)$/;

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

/** What a row says of itself: "plugin-1, parity-market. About plugin-1". */
function RowWords({ row: { state, label } }: { row: ItemOf<'row'> }) {
  const [, name = label, about] = /^(.+?)(?:, | · )(.+)$/.exec(label) ?? [];
  return (
    <span className="flex items-baseline gap-2.5">
      <span className="min-w-0 flex-1">
        {name}
        {about && <span className="type-caption block">{about}</span>}
      </span>
      <span className="type-caption shrink-0">{STATES[state] ?? state}</span>
    </span>
  );
}

const STATES: Readonly<Record<string, string>> = {
  checked: 'selected',
  'not checked': '',
  '●': '',
};

function SliderItem({
  slider: { label, value, at, of },
  disabled,
  press,
}: {
  slider: ItemOf<'slider'>;
  disabled: boolean;
  press: (keys: string) => void;
}) {
  const step = (by: number) =>
    Array(Math.abs(by))
      .fill(by < 0 ? '←' : '→')
      .join(' ');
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
          onValueChange={(to) => to !== at && press(step(to - at))}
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
  choose: (sideways: string) => void;
}) {
  const from = options.findIndex(({ selected }) => selected);
  return (
    <div className="flex justify-end gap-2 pt-1">
      {options.map(({ label, selected }, i) => (
        <Button
          key={label}
          variant={selected ? 'primary' : 'secondary'}
          size="sm"
          tabIndex={-1}
          disabled={disabled}
          onClick={() =>
            choose(
              Array(Math.abs(i - Math.max(from, 0)))
                .fill(i < from ? '←' : '→')
                .join(' '),
            )
          }
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
