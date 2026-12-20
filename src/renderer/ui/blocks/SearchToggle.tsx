import * as React from 'react';
import { Search } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';

export interface SearchToggleProps {
  /** What it searches ("Search files"): its tooltip and its accessible name. */
  title: string;
  /** The search box is unfolded. */
  pressed: boolean;
  onClick: () => void;
  /** Keycaps of the chord that unfolds it, for its tooltip. */
  shortcut?: readonly string[];
  ref?: React.Ref<HTMLButtonElement>;
}

/** The search icon at the end of a view's top row: unfolds its `SearchField`, and folds it again, cleared. */
export function SearchToggle({ title, pressed, onClick, shortcut, ref }: SearchToggleProps) {
  return (
    <IconButton
      ref={ref}
      size="sm"
      title={title}
      shortcut={shortcut}
      pressed={pressed}
      onClick={onClick}
    >
      <Search size={14} strokeWidth={1.8} />
    </IconButton>
  );
}
