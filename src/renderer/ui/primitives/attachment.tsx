import * as React from 'react';
import { X } from 'lucide-react';
import { Button } from './button';
import { Tooltip } from './tooltip';

/** The files of a message in a row over its field, wrapping (shadcn's Attachment Group). `aria-label` names it. */
export function AttachmentGroup(
  props: Omit<React.ComponentProps<'ul'>, 'className'> & { 'aria-label': string },
) {
  return <ul className="flex min-w-0 shrink-0 flex-wrap gap-1.5 px-3 pt-2.5" {...props} />;
}

/** One file, as a chip: its icon, its name and what removes it. */
export function Attachment(props: Omit<React.ComponentProps<'li'>, 'className'>) {
  return (
    <li
      data-slot="attachment"
      className="flex h-7 max-w-60 min-w-0 items-center gap-1.5 rounded-lg border border-line pr-0.5 pl-2"
      {...props}
    />
  );
}

export function AttachmentMedia({ children }: { children: React.ReactNode }) {
  return <span className="flex shrink-0 text-icon">{children}</span>;
}

/** The file's name, cut off where it is long; `tooltip` says where it is. */
export function AttachmentTitle({
  tooltip,
  children,
}: {
  tooltip: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={tooltip}>
      <span className="type-label min-w-0 truncate">{children}</span>
    </Tooltip>
  );
}

/** Takes the file off again; `title` names it. */
export function AttachmentAction({
  title,
  ...props
}: Omit<React.ComponentProps<'button'>, 'className' | 'children'> & { title: string }) {
  return (
    <Tooltip content={title}>
      <Button variant="ghost" size="icon-sm" aria-label={title} {...props}>
        <X size={14} strokeWidth={1.8} />
      </Button>
    </Tooltip>
  );
}
