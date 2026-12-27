import { useState } from 'react';
import { SearchField } from '@renderer/ui/blocks';
import { OptionButton } from '@renderer/ui/components';
import { SwitchRow } from '@renderer/ui/primitives';
import { noteSetting, useDocks } from './dockStore';
import { CHOSEN, focusDock, TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { OptionText } from './OptionText';
import { optionsOf, type OptionItem } from './panelBody';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';

const isSwitch = ({ value }: OptionItem) => value === 'on' || value === 'off';

const holds = ({ label, description, value }: OptionItem, words: string) =>
  [label, description, value].some((said) => said?.toLowerCase().includes(words));

/** Claude Code's settings: a switch for what is on or off, and what the others are set to. */
export function SettingOptions({ taskId, panel, disabled, act, send, outcome }: PanelProps) {
  const opened = useDocks((s) => s.openedSettings[taskId]);
  const [filter, setFilter] = useState('');
  /** Switches pressed that Claude Code hasn't said yet, by their names. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const words = filter.trim().toLowerCase();
  const options = optionsOf(panel).filter((option) => holds(option, words));

  const flip = async ({ key, label }: OptionItem) => {
    if (flipped.has(label)) return;
    setFlipped((now) => new Set([...now, label]));
    await send({ do: 'pick', keys: [key], label });
    setFlipped((now) => new Set([...now].filter((name) => name !== label)));
  };
  const open = ({ key, label }: OptionItem) => {
    noteSetting(taskId, label);
    act({ do: 'pick', keys: [key], label });
  };
  const cancel = () => !disabled && act({ do: 'cancel' });
  const toList = (from: Element) => focusDock(from.closest('section'));
  const toSearch = (section: Element | null | undefined) => {
    const field = section?.querySelector<HTMLElement>('[data-panel-search]');
    field?.focus();
    return !!field;
  };

  return (
    <KeyArea
      long
      onKey={(key) => key === '/' && toSearch(document.activeElement?.closest('section'))}
      onEscape={cancel}
      onAbove={() => toSearch(document.activeElement?.closest('section'))}
    >
      <div className="-mx-2.5 shrink-0">
        <SearchField
          open
          value={filter}
          onChange={setFilter}
          placeholder="Search settings"
          inputProps={{
            'data-panel-search': '',
            onKeyDown: (e) => {
              if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
              if (e.key === 'ArrowDown' || e.key === 'Enter') toList(e.currentTarget);
              else if (e.key === 'Escape' && filter) setFilter('');
              else if (e.key === 'Escape') toList(e.currentTarget);
              else return;
              e.preventDefault();
              e.stopPropagation();
            },
          }}
        />
      </div>
      <div
        {...TAKES_KEYS}
        className="scrollbar-thin-hover -mx-2.5 flex min-h-0 flex-col gap-0.5 overflow-y-auto"
      >
        {options.map((option) => {
          const mark = option.label === opened && CHOSEN;
          return isSwitch(option) ? (
            <SwitchRow
              key={option.label}
              {...mark}
              checked={(option.value === 'on') !== flipped.has(option.label)}
              disabled={disabled || option.disabled}
              onCheckedChange={() => void flip(option)}
            >
              <OptionText option={option} />
            </SwitchRow>
          ) : (
            <OptionButton
              key={option.label}
              {...mark}
              detail={option.value}
              disabled={disabled || option.disabled}
              onClick={() => open(option)}
            >
              <OptionText option={option} />
            </OptionButton>
          );
        })}
        {!options.length && <p className="type-caption px-2.5">No setting matches.</p>}
      </div>
      <PanelFooter>
        <LeaveButton panel={panel} outcome={outcome} disabled={disabled} act={act} />
      </PanelFooter>
    </KeyArea>
  );
}
