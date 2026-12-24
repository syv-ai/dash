import * as React from 'react';
import { Archive, Copy, FileText, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@renderer/ui/primitives';
import { IconButton, StatusDot } from '@renderer/ui/components';
import { Section, Line } from '../GalleryParts';

export function Menus({ pinned }: { pinned: boolean }) {
  // Controlled throughout: `pinned` holds them open, and a switch between
  // controlled and not is one React warns about.
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [popoverOpen, setPopoverOpen] = React.useState(false);
  const [page, setPage] = React.useState('9');
  return (
    <Section title="DropdownMenu · Popover · ContextMenu · Command">
      <DropdownMenu open={pinned || menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton title="More actions">
            <MoreHorizontal size={14} strokeWidth={1.8} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom">
          <DropdownMenuLabel>Task</DropdownMenuLabel>
          <DropdownMenuItem>
            <Pencil size={14} strokeWidth={1.8} />
            Rename
            <DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Copy size={14} strokeWidth={1.8} />
            Copy branch
          </DropdownMenuItem>
          <DropdownMenuItem disabled>
            <Archive size={14} strokeWidth={1.8} />
            Archive
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <Trash2 size={14} strokeWidth={1.8} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="h-44" />
      <Line>
        <Popover open={pinned || popoverOpen} onOpenChange={setPopoverOpen} modal={false}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="secondary">
              Popover
            </Button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" className="w-56">
            <p className="p-3 text-sm text-ink-2">A popover holds a small form or details.</p>
          </PopoverContent>
        </Popover>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary">
              Page {page} of 12
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup value={page} onValueChange={setPage}>
              {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((n) => (
                <DropdownMenuRadioItem key={n} value={n}>
                  Page {n}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </Line>
      <div className="h-8" />
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="rounded-lg bg-hover p-3 text-center text-sm text-ink-3">
            Right-click for a context menu
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItems
            items={[
              { label: 'Open', icon: FileText, onSelect: () => {} },
              { label: 'Copy path', icon: Copy, shortcut: '⌥⌘C', onSelect: () => {} },
              { label: 'Archive', icon: Archive, disabled: true, onSelect: () => {} },
              'separator',
              { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => {} },
            ]}
          />
        </ContextMenuContent>
      </ContextMenu>
      <div className="rounded-lg bg-raised shadow-raised">
        <Command>
          <CommandInput placeholder="Search tasks and actions…" />
          <CommandList>
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup heading="Tasks">
              <CommandItem>
                <StatusDot state="needs" />
                needs-review
              </CommandItem>
              <CommandItem>
                <StatusDot state="work" />
                primitives
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="Actions">
              <CommandItem>
                <Plus size={14} strokeWidth={1.8} />
                New task
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
    </Section>
  );
}
