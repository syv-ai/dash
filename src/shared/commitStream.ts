/** A pre-commit hook's verdict, as pre-commit and prek print it. */
export type HookStatus = 'Passed' | 'Failed' | 'Skipped';

/** What a streamed commit reports about its hooks, as main parses git's output. */
export type HookEvent =
  | { type: 'hookResult'; name: string; status: HookStatus }
  | {
      type: 'hookMeta';
      key: 'id' | 'exit' | 'duration' | 'modified';
      value: string | number | true;
    }
  | { type: 'hookDiagnostic'; text: string }
  | { type: 'rawOutput'; text: string };

/** How a streamed commit ended. */
export interface CommitClose {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  /** Dash cancelled it. Not read off `signal`: on Windows a tree kill ends git with exit 1. */
  cancelled: boolean;
}

/** What a streamed commit reports: each pre-commit hook as it runs, then the close. */
export type CommitStreamEvent = HookEvent | ({ type: 'close' } & CommitClose);
