import type { ReactNode } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@renderer/ui/primitives';
import { ListRow } from '@renderer/ui/components';
import { BranchChevron } from '@renderer/ui/blocks';

/** A quiet chevron row that shows and hides a list beneath it (archived tasks, other sessions). */
export function Disclosure({
  label,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <ListRow
          size="sm"
          dimmed
          leading={
            <span className="-ml-1.5 flex w-6 justify-center">
              <BranchChevron open={open} />
            </span>
          }
        >
          {label}
        </ListRow>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-px pl-5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
