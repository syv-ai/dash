import { useState, useRef, useCallback, useMemo } from 'react';
import type { SearchAddon, ISearchOptions } from '@xterm/addon-search';
import type { ITheme } from '@xterm/xterm';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button, Input, Tooltip } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';
import { useTerminalSearch } from './engine/useXtermHost';
import { pageFocus, searchDecorations } from './searchDecorations';

interface TerminalSearchProps {
  searchAddon: SearchAddon;
  /** The xterm theme the terminal draws in, which its marks are built on. */
  theme: ITheme;
  onClose: () => void;
}

export function TerminalSearch({ searchAddon, theme, onClose }: TerminalSearchProps) {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Read each render (one computed-style read): the app's theme can change
  // the focus colour while the terminal's palette stays the same object.
  const focus = pageFocus();
  const decorations = useMemo(() => searchDecorations(theme, focus), [theme, focus]);
  const searchOptions: ISearchOptions = useMemo(
    () => ({ caseSensitive, decorations }),
    [caseSensitive, decorations],
  );
  const results = useTerminalSearch(searchAddon, inputRef, query, searchOptions);

  const findNext = useCallback(() => {
    if (query) searchAddon.findNext(query, searchOptions);
  }, [query, searchAddon, searchOptions]);

  const findPrev = useCallback(() => {
    if (query) searchAddon.findPrevious(query, searchOptions);
  }, [query, searchAddon, searchOptions]);

  const handleClose = useCallback(() => {
    searchAddon.clearDecorations();
    onClose();
  }, [searchAddon, onClose]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) findPrev();
      else findNext();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleClose();
    }
  };

  const counter =
    !query || results.resultCount === 0
      ? query
        ? 'No results'
        : ''
      : `${results.resultIndex + 1}/${results.resultCount}`;

  return (
    <div className="absolute top-1 right-1 z-20 flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-raised shadow-raised">
      <Input
        embedded
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find"
        className="h-6 w-44"
      />
      <span className="min-w-14 select-none text-right text-xs tabular-nums text-ink-3">
        {counter}
      </span>
      <Tooltip content="Match case">
        <Button
          variant="ghost"
          size="xs"
          aria-label="Match case"
          pressed={caseSensitive}
          onClick={() => setCaseSensitive((v) => !v)}
        >
          Aa
        </Button>
      </Tooltip>
      <IconButton size="sm" title="Previous match (Shift+Enter)" onClick={findPrev}>
        <ChevronUp size={14} strokeWidth={1.8} />
      </IconButton>
      <IconButton size="sm" title="Next match (Enter)" onClick={findNext}>
        <ChevronDown size={14} strokeWidth={1.8} />
      </IconButton>
      <IconButton size="sm" title="Close (Esc)" onClick={handleClose}>
        <X size={14} strokeWidth={1.8} />
      </IconButton>
    </div>
  );
}
