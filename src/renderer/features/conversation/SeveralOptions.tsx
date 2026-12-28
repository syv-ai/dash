import { useRef } from 'react';
import { aroundOptions, optionsOf } from '@shared/conversation/panelItems';
import { CheckboxField } from '@renderer/ui/components';
import { Button } from '@renderer/ui/primitives';
import { focusTab, TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { FEW_OPTIONS } from './OneOption';
import { OptionText } from './OptionText';
import { usePanelDraft } from './panelDraftStore';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelCaption } from './PanelText';

/** A panel answered with any of its options, sent together. */
export function SeveralOptions({ taskId, rev, panel, disabled, act, outcome }: PanelProps) {
  const options = optionsOf(panel);
  const { list, after } = aroundOptions(panel);
  const area = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = usePanelDraft({ taskId, rev }, 'picked', () =>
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
          Submit
        </Button>
      </PanelFooter>
    </KeyArea>
  );
}
