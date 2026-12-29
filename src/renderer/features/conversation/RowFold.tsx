import { createContext, use, type ComponentProps } from 'react';
import { TraceCollapsible } from '@renderer/ui/primitives';

/** The row a fold is in, and what the person has open in the conversation: a row far up is let go of and drawn anew. */
export const FoldsContext = createContext<{ row: string; open: Set<string> } | null>(null);

/** A step in a row that opens, and is still open when its row is drawn anew; `name` tells it from others in the row. */
export function RowFold({
  name = '',
  ...props
}: Omit<ComponentProps<typeof TraceCollapsible>, 'defaultOpen' | 'onOpenChange'> & {
  name?: string;
}) {
  const folds = use(FoldsContext);
  const id = `${folds?.row} ${name}`;
  return (
    <TraceCollapsible
      {...props}
      defaultOpen={folds?.open.has(id)}
      onOpenChange={(isOpen) => (isOpen ? folds?.open.add(id) : folds?.open.delete(id))}
    />
  );
}
