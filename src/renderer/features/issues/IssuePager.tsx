import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';

/** The pages of a listing, a row under it: the one before, which one shows
 *  (a press picks any other) and the one after. */
export function IssuePager({
  many,
  page,
  pages,
  onTurn,
}: {
  /** What the pages are of ("work items"). */
  many: string;
  page: number;
  pages: number;
  onTurn: (page: number) => void;
}) {
  return (
    <nav
      aria-label={`Pages of ${many}`}
      className="flex h-9 shrink-0 items-center justify-center gap-1 border-t border-line"
    >
      <IconButton
        size="sm"
        title="Previous page"
        disabled={page <= 1}
        onClick={() => onTurn(page - 1)}
      >
        <ChevronLeft size={14} strokeWidth={1.8} />
      </IconButton>
      <DropdownMenu>
        <span aria-live="polite" aria-atomic>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <span className="tabular-nums">
                Page {page} of {pages}
              </span>
            </Button>
          </DropdownMenuTrigger>
        </span>
        <DropdownMenuContent side="top" align="center">
          <DropdownMenuRadioGroup value={String(page)} onValueChange={(p) => onTurn(Number(p))}>
            {Array.from({ length: pages }, (_, i) => String(i + 1)).map((p) => (
              <DropdownMenuRadioItem key={p} value={p}>
                Page {p}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton
        size="sm"
        title="Next page"
        disabled={page >= pages}
        onClick={() => onTurn(page + 1)}
      >
        <ChevronRight size={14} strokeWidth={1.8} />
      </IconButton>
    </nav>
  );
}
