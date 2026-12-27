import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { aroundOptions, optionsOf } from '@shared/conversation/panelItems';
import { cn } from '@renderer/lib';
import {
  Button,
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireItem,
  QuestionnaireTitle,
} from '@renderer/ui/primitives';
import { TAKES_KEYS } from './dockFocus';
import { FEW_OPTIONS } from './OneOption';
import { OptionText } from './OptionText';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelCaption, PanelText } from './PanelText';

/** One of Claude's questions, under its `head`: one answer goes as it is pressed, by its number or with Enter; several go with Enter. */
export function QuestionAsked({
  taskId,
  panel,
  disabled,
  act,
  outcome,
  head,
}: PanelProps & { head: ReactNode }) {
  const isSeveral = panel.input.kind === 'number' && panel.input.several;
  const options = optionsOf(panel);
  const { list, after } = aroundOptions(panel);
  const [picked, setPicked] = useState(() =>
    options.filter(({ selected }) => selected).map(({ key }) => key),
  );
  const choose = (key: string) => {
    if (disabled) return;
    if (!isSeveral) setPicked([key]);
    else setPicked(picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key]);
  };
  const send = (chosen = picked) => {
    if (disabled || !chosen.length) return;
    // In the panel's order, whichever order they were ticked in.
    act({ do: 'pick', keys: options.map(({ key }) => key).filter((key) => chosen.includes(key)) });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    const option = options.find(({ key, disabled: off }) => key === e.key && !off);
    if (e.key === 'Escape') {
      if (!disabled) act({ do: 'cancel' });
    } else if (e.key === 'Enter') {
      // The one the keyboard is on, though it was not chosen yet.
      const at = e.target instanceof HTMLInputElement ? e.target.value : undefined;
      send(isSeveral || !at ? picked : [at]);
    } else if (option) {
      choose(option.key);
      if (!isSeveral) send([option.key]);
    } else return;
    e.preventDefault();
  };
  return (
    <Questionnaire
      item="asked"
      className={cn(options.length > FEW_OPTIONS ? 'min-h-60 shrink-99' : 'shrink-0')}
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <QuestionnaireItem name="asked" multiple={isSeveral}>
        <QuestionnaireTitle>{head}</QuestionnaireTitle>
        <PanelText
          taskId={taskId}
          items={panel.asks?.kind === 'questions' ? panel.asks.items : []}
        />
        <QuestionnaireChoices {...TAKES_KEYS}>
          {list.map((item, i) =>
            item.kind === 'option' ? (
              <QuestionnaireChoice
                key={item.key}
                value={item.key}
                shortcut={item.key}
                checked={picked.includes(item.key)}
                disabled={item.disabled}
                onChoose={() => choose(item.key)}
                onPress={isSeveral ? undefined : () => send([item.key])}
              >
                <OptionText option={item} />
              </QuestionnaireChoice>
            ) : (
              <PanelCaption key={`between ${i}`} items={[item]} />
            ),
          )}
        </QuestionnaireChoices>
        <PanelCaption items={after} />
      </QuestionnaireItem>
      <PanelFooter>
        <LeaveButton panel={panel} outcome={outcome} disabled={disabled} act={act} />
        <Button type="submit" size="sm" disabled={disabled || !picked.length}>
          Next
        </Button>
      </PanelFooter>
    </Questionnaire>
  );
}
