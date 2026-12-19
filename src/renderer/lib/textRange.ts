import type { FileContentMatch } from '@shared/search';

/** A span of text, 1-based (Monaco's IRange shape, so LSP ranges convert to it). */
export interface TextRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/** A search's matching line as the editor selects it. */
export const matchRange = ({ line, column, start, end }: FileContentMatch): TextRange => ({
  startLineNumber: line,
  startColumn: column,
  endLineNumber: line,
  endColumn: column + end - start,
});
