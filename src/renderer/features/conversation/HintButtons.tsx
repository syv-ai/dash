import type { Hint } from '@shared/conversation/panel';
import { Button, Kbd } from '@renderer/ui/primitives';

/** The keys a panel says it takes, as buttons named for what they do. */
export function HintButtons({
  hints,
  disabled,
  press,
}: {
  hints: Hint[];
  disabled: boolean;
  press: (chord: string) => void;
}) {
  if (!hints.length) return null;
  return (
    <div className="mr-auto flex min-w-0 flex-wrap gap-1.5">
      {hints.map(({ chord, action }) => (
        <Button
          key={`${chord} ${action}`}
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => press(chord)}
        >
          <Kbd>{chord}</Kbd>
          {action}
        </Button>
      ))}
    </div>
  );
}
