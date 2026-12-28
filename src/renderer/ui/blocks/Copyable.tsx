import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton';

/** What can be copied whole: its button shows over its corner while it is hovered or holds the keyboard. */
export function Copyable({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="group/copyable relative">
      {children}
      <div className="absolute top-1.5 right-1.5 rounded-md bg-raised opacity-0 transition-opacity group-focus-within/copyable:opacity-100 group-hover/copyable:opacity-100 has-data-copied:opacity-100">
        <CopyButton text={text} />
      </div>
    </div>
  );
}
