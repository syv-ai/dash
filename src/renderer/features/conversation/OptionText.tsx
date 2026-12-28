import type { OptionItem } from '@shared/conversation/panelItems';

/** An option's words: its label, whether it is the one in use, and what it says of itself. */
export function OptionText({ option: { label, description, selected } }: { option: OptionItem }) {
  return (
    <>
      {label}
      {selected && ' (current)'}
      {description && <span className="type-caption block">{description}</span>}
    </>
  );
}
