/** A span of text, 1-based (Monaco's IRange shape, so LSP ranges convert to it). */
export interface TextRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}
