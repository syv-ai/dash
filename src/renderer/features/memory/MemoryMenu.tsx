import { Copy, FolderOpen, MoreHorizontal } from 'lucide-react';
import type { ProjectMemory } from '@shared/memory';
import { copyText, revealLabel } from '@renderer/platform';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { revealMemoryFolder } from './actions';

/** The Memory pane's More menu, in its host's top row: the folder, revealed or its path copied. */
export function MemoryMenu({
  projectPath,
  memory,
}: {
  projectPath: string;
  memory: ProjectMemory;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="sm" title="More">
          <MoreHorizontal size={14} strokeWidth={1.8} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={!memory.exists}
          onSelect={() => void revealMemoryFolder(projectPath)}
        >
          <FolderOpen size={14} strokeWidth={1.8} />
          {revealLabel()}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => copyText(memory.dir, 'path')}>
          <Copy size={14} strokeWidth={1.8} />
          Copy folder path
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
