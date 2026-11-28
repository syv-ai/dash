import type {
  DirEntry,
  EditorBlameResult,
  EditorCommitListItem,
  EditorReadBranchResult,
  EditorReadCommitResult,
  EditorReadWorkingResult,
  EditorWriteResult,
  FileChange,
  IpcResponse,
  PreviewImage,
  RepoListing,
} from '../../types';
import type { Direct } from '../contract';

/** The diff editor: read and write working files and browse commits. */
export interface EditorInvoke {
  'editor:readWorking': Direct<
    'editorReadWorking',
    [args: { cwd: string; filePath: string; ref: 'HEAD' | 'index' }],
    IpcResponse<EditorReadWorkingResult>
  >;
  /** A file at `hash` against its parent, or against `base` when given (a PR's merge-base). */
  'editor:readCommit': Direct<
    'editorReadCommit',
    [args: { cwd: string; filePath: string; hash: string; base?: string }],
    IpcResponse<EditorReadCommitResult>
  >;
  'editor:writeWorking': Direct<
    'editorWriteWorking',
    [
      args: {
        cwd: string;
        filePath: string;
        content: string;
        expectedMtimeMs: number;
        expectedSizeBytes: number;
      },
    ],
    IpcResponse<EditorWriteResult>
  >;
  'editor:listCommits': Direct<
    'editorListCommits',
    [
      args: {
        cwd: string;
        limit?: number;
        /** The commits of `base..head` (two shas: a PR's) instead of HEAD's history. */ range?: {
          base: string;
          head: string;
        };
      },
    ],
    IpcResponse<EditorCommitListItem[]>
  >;
  'editor:listFilesInCommit': Direct<
    'editorListFilesInCommit',
    [args: { cwd: string; hash: string; base?: string }],
    IpcResponse<FileChange[]>
  >;
  'editor:listRepoFiles': Direct<
    'editorListRepoFiles',
    [args: { cwd: string; source: { kind: 'working' } | { kind: 'commit'; hash: string } }],
    IpcResponse<RepoListing>
  >;
  /** One directory's entries, for a folder the tree lists lazily. */
  'editor:listDir': Direct<
    'editorListDir',
    [args: { cwd: string; dirPath: string }],
    IpcResponse<DirEntry[]>
  >;
  /** Watch `cwd`'s files while the all-files tree shows them (ref-counted:
   *  pair each call with `editorUnwatchTree`). */
  'editor:watchTree': Direct<'editorWatchTree', [args: { cwd: string }], IpcResponse<void>>;
  'editor:unwatchTree': Direct<'editorUnwatchTree', [args: { cwd: string }], IpcResponse<void>>;
  /** The images a rendered preview names, each `paths` entry resolved from the
   *  document's folder (repo-relative, or absolute in a task's outside
   *  folder), as `data:` URIs or refusals, in order (`previewImages.ts`). */
  'editor:readImages': Direct<
    'editorReadImages',
    [args: { cwd: string; paths: string[] }],
    IpcResponse<PreviewImage[]>
  >;
  /** A file's text at `base` (left) and on disk (right): a live PR view. */
  'editor:readAgainstBase': Direct<
    'editorReadAgainstBase',
    [args: { cwd: string; filePath: string; base: string }],
    IpcResponse<EditorReadBranchResult>
  >;
  'editor:blame': Direct<
    'editorBlame',
    [args: { cwd: string; filePath: string; ref: string | null }],
    IpcResponse<EditorBlameResult>
  >;
}
