/** A folder's paths for the editor's tree: its files, and the directories git
 *  lists as a single entry (a symlinked directory, or a fully ignored one),
 *  which the tree shows as folders and lists lazily (`editor:listDir`). */
export interface RepoListing {
  files: string[];
  dirs: string[];
  /** The working tree's: its gitignored files and folders, read with it so a
   *  tree shows them in the same frame as the rest. */
  ignored?: RepoListing;
}

/** One entry of a directory listed for the tree; `dir` follows symlinks. */
export interface DirEntry {
  name: string;
  dir: boolean;
}

/** Working-tree read: original (HEAD/index) + working copy with disk metadata. */
export interface EditorReadWorkingResult {
  originalContent: string; // '' for untracked / new files
  workingContent: string | null; // null when the file is deleted on disk
  mtimeMs: number; // 0 when working file is absent
  sizeBytes: number; // 0 when working file is absent
  isBinary: boolean; // true → content fields are ''
  isLargeFile: boolean; // true → content fields are ''
  language: string; // Monaco language id; '' fallback
}

/** A preview's image (`editor:readImages`), inlined as a `data:` URI, or why
 *  not: outside the editor's root (or a link out of it), not an image type by
 *  its name and bytes, over the cap, or not there. */
export type PreviewImage =
  | { dataUri: string }
  | { refused: 'outside' | 'type' | 'size' | 'missing' };

/** What a link's path names on disk; a file by its absolute path. */
export type LocatedFile = { found: 'file'; path: string } | { found: 'folder' | 'nothing' };

/** Commit read: parent (original) vs commit (modified). No disk metadata; read-only. */
export interface EditorReadCommitResult {
  originalContent: string; // parent commit's content; '' for root commit / added files
  modifiedContent: string; // this commit's content; '' for deleted files
  isBinary: boolean;
  isLargeFile: boolean;
  language: string;
}

/** Branch-diff read: file content at the base branch (original) + working
 *  copy on disk (modified). Editable, like working-view: disk metadata is
 *  returned so the existing stale-check + writeWorking path works unchanged. */
export interface EditorReadBranchResult {
  originalContent: string; // git show <base>:<path>; '' when missing in base
  workingContent: string | null; // null when deleted on disk
  mtimeMs: number; // 0 when working file is absent
  sizeBytes: number; // 0 when working file is absent
  isBinary: boolean;
  isLargeFile: boolean;
  language: string;
}

export type EditorWriteResult =
  | { ok: true; mtimeMs: number; sizeBytes: number }
  | { ok: false; stale: true; currentMtimeMs: number; currentSizeBytes: number };

/** One git-blame record per final line of a file (line is 1-indexed). Faithful
 *  to `git blame --incremental`; presentation decisions live in the renderer. */
export interface BlameLine {
  line: number; // 1-indexed final line number
  sha: string; // 40-char commit hash; all-zeros when uncommitted
  shortSha: string; // 7-char abbreviation (of sha, so '0000000' when uncommitted)
  author: string; // author name as reported by git
  authorEmail: string; // author email, angle brackets stripped
  authorTime: number; // author time, unix seconds (0 when absent)
  summary: string; // commit subject line
  uncommitted: boolean; // true → not-yet-committed working-tree line
}

/** Result of editor:blame — one entry per line, in ascending line order. */
export interface EditorBlameResult {
  lines: BlameLine[];
}

/** Commit summary for the diff editor's commit drawer. Includes the body so
 *  hover popovers can render the full message without a second IPC. */
export interface EditorCommitListItem {
  hash: string;
  shortHash: string;
  authorName: string;
  authorDate: number;
  subject: string;
  body: string;
  /** Lines added/removed by this commit (summed across its files). 0 for merge
   *  commits, which carry no diffstat. */
  additions: number;
  deletions: number;
}
