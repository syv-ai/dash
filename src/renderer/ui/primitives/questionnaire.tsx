import * as React from 'react';
import { Questionnaire as QuestionnairePrimitive } from '@shadcn/react/questionnaire';
import { cn } from '@renderer/lib';
import { CheckboxMark } from './checkbox';
import { Kbd } from './kbd';

/**
 * A question with its answers to choose from, on shadcn's Questionnaire. The
 * arrows go through the answers, and choose as they go where there is one to
 * choose. What sends it is its owner's: `onSubmit`, by its button or a key.
 */
export function Questionnaire({
  className,
  ...props
}: React.ComponentProps<typeof QuestionnairePrimitive.Root>) {
  return (
    <QuestionnairePrimitive.Root
      className={cn('flex min-h-0 flex-col gap-3', className)}
      {...props}
    />
  );
}

/** One question, a group its title names; `multiple` takes several answers. */
export function QuestionnaireItem(props: React.ComponentProps<typeof QuestionnairePrimitive.Item>) {
  return (
    <QuestionnairePrimitive.Item
      className="flex min-h-0 min-w-0 flex-col gap-3 outline-none"
      {...props}
    />
  );
}

/** The question. `contents`, as a browser sets a legend outside its group's layout. */
export function QuestionnaireTitle({ children }: { children: React.ReactNode }) {
  return (
    <QuestionnairePrimitive.Title className="contents">{children}</QuestionnairePrimitive.Title>
  );
}

export function QuestionnaireChoices(
  props: Omit<React.ComponentProps<typeof QuestionnairePrimitive.Choices>, 'className'>,
) {
  return (
    <QuestionnairePrimitive.Choices
      className="scrollbar-thin-hover -mx-2.5 flex min-h-0 flex-col gap-0.5 overflow-y-auto"
      {...props}
    />
  );
}

/** An answer, a row pressed anywhere: its mark, its words, and the key that picks it. */
export function QuestionnaireChoice({
  value,
  checked,
  disabled,
  shortcut,
  onChoose,
  onPress,
  children,
}: {
  value: string;
  checked: boolean;
  disabled?: boolean;
  shortcut?: string;
  /** Chosen or taken back, by whatever means. */
  onChoose: () => void;
  /** Pressed with the mouse, after `onChoose`. */
  onPress?: () => void;
  children: React.ReactNode;
}) {
  return (
    <QuestionnairePrimitive.Choice
      value={value}
      checked={checked}
      disabled={disabled}
      onChange={onChoose}
      className="row-focus flex w-full shrink-0 items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink transition-colors hover:bg-hover data-disabled:pointer-events-none data-disabled:opacity-40"
    >
      <QuestionnairePrimitive.ChoiceInput
        data-row-label=""
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        // The browser's arrow keys choose by a click too, one that counts no presses.
        onClick={(e) => {
          if (e.detail > 0) onPress?.();
        }}
      />
      <span className="flex h-lh items-center">
        <CheckboxMark decorative checked={checked} />
      </span>
      <QuestionnairePrimitive.ChoiceLabel className="min-w-0 flex-1 wrap-anywhere">
        {children}
      </QuestionnairePrimitive.ChoiceLabel>
      {shortcut && (
        <span aria-hidden className="flex h-lh items-center">
          <Kbd>{shortcut}</Kbd>
        </span>
      )}
    </QuestionnairePrimitive.Choice>
  );
}
