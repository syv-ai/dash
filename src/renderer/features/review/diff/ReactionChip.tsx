import { Button, Tooltip } from '@renderer/ui/primitives';

/** One reaction as a toggle, pressed when the viewer gave it. Neutral, not a forge's blue:
 *  colour means agent state. */
export function ReactionChip({
  emoji,
  name,
  count,
  pressed,
  disabled = false,
  onToggle,
}: {
  emoji: string;
  name: string;
  count: number;
  pressed: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  const label = `${name} · ${count}${pressed ? ' · you reacted' : ''}`;
  return (
    <Tooltip content={pressed ? `${name}: click to take yours back` : name}>
      <Button
        variant="chip"
        aria-label={label}
        pressed={pressed}
        disabled={disabled}
        onClick={onToggle}
      >
        <span aria-hidden className="text-sm leading-none">
          {emoji}
        </span>
        {count}
      </Button>
    </Tooltip>
  );
}
