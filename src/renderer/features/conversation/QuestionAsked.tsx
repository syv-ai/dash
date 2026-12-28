import { useRef, type KeyboardEvent } from 'react';
import type { AskedQuestions } from '@shared/conversation/panel';
import { aroundOptions, optionsOf } from '@shared/conversation/panelItems';
import { cn } from '@renderer/lib';
import {
  Button,
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireItem,
  QuestionnaireOwnChoice,
  QuestionnaireTitle,
} from '@renderer/ui/primitives';
import { TAKES_KEYS } from './dockFocus';
import { FEW_OPTIONS } from './OneOption';
import { OptionText } from './OptionText';
import { usePanelDraft } from './panelDraftStore';
import { LeaveButton, PanelFooter, type PanelProps } from './PanelFooter';
import { PanelHead } from './PanelHead';
import { PanelCaption, PanelText } from './PanelText';

/**
 * One of Claude's questions: one answer goes as it is pressed,
 * by its number or with Enter; several go with Enter, and so does one in the
 * person's own words, which is written in its row.
 */
export function QuestionAsked({
  taskId,
  rev,
  panel,
  disabled,
  act,
  outcome,
  questions,
  title,
}: PanelProps & { questions: AskedQuestions; title: string }) {
  const isSeveral = panel.input.kind === 'number' && panel.input.several;
  const isAlone = questions.steps.length === 1;
  const options = optionsOf(panel);
  const { list, after } = aroundOptions(panel);
  // The next question may come in the same panel.
  const draftOf = (field: string) => `${field} ${questions.question}`;
  const [picked, setPicked] = usePanelDraft({ taskId, rev }, draftOf('picked'), () =>
    options.filter(({ selected }) => selected).map(({ key }) => key),
  );
  const { ownKey } = questions;
  const [own, setOwn] = usePanelDraft({ taskId, rev }, draftOf('own'), () => '');
  const field = useRef<HTMLTextAreaElement>(null);
  const lacksWords = (keys: string[]) => ownKey !== null && keys.includes(ownKey) && !own.trim();
  const choose = (key: string) => {
    if (disabled) return;
    if (!isSeveral) setPicked([key]);
    else setPicked(picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key]);
  };
  const chooseOwn = (key: string) => {
    choose(key);
    if (!isSeveral || !picked.includes(key)) field.current?.focus();
  };
  const write = (key: string, text: string) => {
    setOwn(text);
    if (!isSeveral) setPicked([key]);
    else setPicked([...picked.filter((k) => k !== key), ...(text.trim() ? [key] : [])]);
  };
  const send = (chosen = picked) => {
    if (disabled || !chosen.length) return;
    if (lacksWords(chosen)) {
      field.current?.focus();
      return;
    }
    act({
      do: 'pick',
      // In the panel's order, whichever order they were ticked in.
      keys: options.map(({ key }) => key).filter((key) => chosen.includes(key)),
      ...(ownKey !== null && chosen.includes(ownKey) && { own: own.trim() }),
    });
  };
  /** Keys in the field for the person's own words: the rest are its text. */
  const onFieldKey = (e: KeyboardEvent, { selectionEnd }: HTMLTextAreaElement): boolean => {
    if (e.key === 'Enter' && !e.shiftKey) {
      send();
      return true;
    }
    const isUp = e.key === 'ArrowUp' && selectionEnd === 0;
    // Back to the list, as Escape goes in Claude Code.
    if (e.key !== 'Escape' && !isUp) return false;
    const controls = e.currentTarget.querySelectorAll('input');
    controls[controls.length - (isUp ? 2 : 1)]?.focus();
    return true;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.target instanceof HTMLTextAreaElement) {
      if (onFieldKey(e, e.target)) e.preventDefault();
      return;
    }
    const option = options.find(({ key, disabled: off }) => key === e.key && !off);
    if (e.key === 'Escape') {
      if (!disabled) act({ do: 'cancel' });
    } else if (e.key === 'Enter') {
      // The one the keyboard is on, though it was not chosen yet.
      const at = e.target instanceof HTMLInputElement ? e.target.value : undefined;
      send(isSeveral || !at ? picked : [at]);
    } else if (option && option.key === ownKey) chooseOwn(option.key);
    else if (option) {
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
        <QuestionnaireTitle>
          <PanelHead panel={panel} title={title} isAsking />
        </QuestionnaireTitle>
        <PanelText taskId={taskId} items={questions.items} />
        <QuestionnaireChoices {...TAKES_KEYS}>
          {list.map((item, i) =>
            item.kind !== 'option' ? (
              <PanelCaption key={`between ${i}`} items={[item]} />
            ) : item.key === ownKey ? (
              <QuestionnaireOwnChoice
                key={item.key}
                ref={field}
                value={item.key}
                shortcut={item.key}
                label={item.label}
                placeholder="Something else: write your own answer"
                checked={picked.includes(item.key)}
                disabled={item.disabled}
                text={own}
                onChoose={() => chooseOwn(item.key)}
                onWrite={(text) => write(item.key, text)}
              />
            ) : (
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
            ),
          )}
        </QuestionnaireChoices>
        <PanelCaption items={after} />
      </QuestionnaireItem>
      <PanelFooter>
        <LeaveButton panel={panel} outcome={outcome} disabled={disabled} act={act} />
        <Button type="submit" size="sm" disabled={disabled || !picked.length || lacksWords(picked)}>
          {isAlone ? 'Submit' : 'Next'}
        </Button>
      </PanelFooter>
    </Questionnaire>
  );
}
