/** The task sidebar's searches beyond what a view filters itself: a folder's file contents, a repo's commits. */

import type { EditorCommitListItem } from './editor';

/** The shortest query main searches for: a single character matches nearly everything. */
export const SEARCH_MIN_CHARS = 2;
/** The longest query any search takes. */
export const SEARCH_MAX_CHARS = 200;

/** The most files a content search lists. */
export const CONTENT_MAX_FILES = 200;
/** The most matching lines it lists from one file. */
export const CONTENT_MAX_PER_FILE = 20;
/** The most matching lines it lists in all. */
export const CONTENT_MAX_MATCHES = 1000;
/** How much of a matching line it keeps, round the match, in characters. */
export const CONTENT_PREVIEW_CHARS = 240;

/** One matching line. */
export interface FileContentMatch {
  /** 1-based. */
  line: number;
  /** 1-based, in UTF-16 units of the line, as the editor counts. */
  column: number;
  /** The line, cut round the match when long. */
  preview: string;
  /** Where the match is in `preview`: `start` inclusive, `end` exclusive. */
  start: number;
  end: number;
}

/** A file's matching lines. */
export interface FileContentHit {
  /** Relative to the folder searched, `/`-joined. */
  path: string;
  matches: FileContentMatch[];
}

export interface FileContentSearch {
  files: FileContentHit[];
  /** More matched than a cap let through. */
  truncated: boolean;
}

/** The most commits a message or author search lists. */
export const COMMIT_SEARCH_MAX = 100;
/** The shortest query searched for in commits' changes: shorter is in nearly every diff. */
export const CHANGES_MIN_CHARS = 3;
/** How many of the newest commits a search of changes reads through. */
export const CHANGES_WINDOW = 2000;

/** Where a commit matched a query. */
export type CommitMatch = 'message' | 'author' | 'sha' | 'changes';

export type CommitSearchHit = EditorCommitListItem & { matched: CommitMatch[] };

export interface CommitSearch {
  /** Newest first. */
  commits: CommitSearchHit[];
  /** More matched than a cap let through. */
  truncated: boolean;
  /** The search of changes ran out of time and was stopped: what it lists is none of it. */
  stopped: boolean;
}
