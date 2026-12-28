import { Check } from 'lucide-react';
import type { QuestionStep } from '@shared/conversation/panel';
import { cn } from '@renderer/lib';

/** Said of a step to who can't see how it is drawn. */
const STATES: Readonly<Record<QuestionStep['state'], string | null>> = {
  answered: ', answered',
  now: null,
  next: ', to come',
};

/** The questions asked together, by name: those answered, the one on screen, and what is to come. */
export function QuestionSteps({ steps }: { steps: readonly QuestionStep[] }) {
  return (
    <ol aria-label="Questions" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
      {steps.map(({ name, state }, i) => (
        <li
          key={`${i} ${name}`}
          aria-current={state === 'now' ? 'step' : undefined}
          className="flex items-center gap-1.5"
        >
          {state === 'answered' && (
            <Check size={14} strokeWidth={1.8} aria-hidden className="text-icon" />
          )}
          <span className={cn(state === 'now' ? 'type-body' : 'type-caption')}>{name}</span>
          {STATES[state] && <span className="sr-only">{STATES[state]}</span>}
        </li>
      ))}
    </ol>
  );
}
