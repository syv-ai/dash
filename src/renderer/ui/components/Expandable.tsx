import React from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
} from '@renderer/ui/primitives';

interface ExpandableProps {
  label: string;
  /** Open on first render — pass true when the section already has content. */
  defaultOpen?: boolean;
  /** Quiet text after the label (e.g. "optional"). */
  hint?: string;
  children: React.ReactNode;
}

/** A light disclosure for optional fields in a form (a context prompt,
 *  worktree scripts); folded, they stay mounted and keep what was typed.
 *  Forms only; a section inside a view is a collapsible `DetailSection` (PR-review log D273). */
export function Expandable({ label, defaultOpen = false, hint, children }: ExpandableProps) {
  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger className="-ml-0.5 flex items-center gap-1 rounded-sm">
        <DisclosureChevron />
        <span className="type-label">{label}</span>
        {hint && <span className="type-caption">{hint}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-1.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
