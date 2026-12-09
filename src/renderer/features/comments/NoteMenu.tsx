import { useState, type CSSProperties } from 'react';
import { ArrowRightLeft, Pencil, Send, Trash2 } from 'lucide-react';
import type { DiffComment } from '@shared/diffComments';
import {
  Command,
  CommandItem,
  CommandList,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@renderer/ui/primitives';
import type { NoteAction } from './noteHere';

const LABELS: Record<NoteAction, string> = {
  edit: 'Edit',
  send: 'Send to agent',
  promote: 'Make it a comment',
  demote: 'Make it a note',
  delete: 'Delete',
};

const ICONS: Record<NoteAction, typeof Pencil> = {
  edit: Pencil,
  send: Send,
  promote: ArrowRightLeft,
  demote: ArrowRightLeft,
  delete: Trash2,
};

interface Props {
  /** The note ⌘. opened the menu on; null: closed. */
  comment: DiffComment | null;
  /** Where its lines start, in the editor area (px). */
  top: number;
  left: number;
  actions(c: DiffComment): NoteAction[];
  onAction(action: NoteAction, c: DiffComment): void;
  onClose(): void;
  /** Keys back in the code when the menu leaves them nowhere (Escape, a pick that moves no focus). */
  onRefocus(): void;
}

/** ⌘.'s menu on a note, at its lines: Edit, Send to agent, its kind, Delete. */
export function NoteMenu({ comment, top, left, actions, onAction, onClose, onRefocus }: Props) {
  // The last one shown, so the menu keeps its rows while it fades out.
  const [shown, setShown] = useState(comment);
  if (comment && comment !== shown) setShown(comment);
  return (
    <div
      className="pointer-events-none absolute top-(--menu-top) left-(--menu-left)"
      style={{ '--menu-top': `${top}px`, '--menu-left': `${left}px` } as CSSProperties}
    >
      <Popover open={comment !== null} onOpenChange={(open) => !open && onClose()}>
        <PopoverAnchor />
        <PopoverContent
          side="bottom"
          sideOffset={4}
          className="w-52"
          aria-label="Note"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // An edit's composer took the keys already; anything else leaves them on the page.
            const at = document.activeElement;
            if (!at || at === document.body) onRefocus();
          }}
        >
          {shown && (
            <Command autoFocus loop shouldFilter={false}>
              <CommandList>
                {actions(shown).map((action) => {
                  const Icon = ICONS[action];
                  return (
                    <CommandItem
                      key={action}
                      value={action}
                      variant={action === 'delete' ? 'destructive' : 'default'}
                      onSelect={() => {
                        onClose();
                        onAction(action, shown);
                      }}
                    >
                      <Icon size={14} strokeWidth={1.8} />
                      {LABELS[action]}
                    </CommandItem>
                  );
                })}
              </CommandList>
            </Command>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
