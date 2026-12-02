import type {
  DirEntry,
  EditorBlameResult,
  EditorCommitListItem,
  EditorReadBranchResult,
  EditorReadCommitResult,
  EditorReadWorkingResult,
  EditorWriteResult,
  PreviewImage,
  RepoListing,
} from '../../editor';
import type { FileChange } from '../../git';
import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** The diff editor: read and write working files and browse commits. */
export interface EditorInvoke {
  'editor:readWorking': Invoke<
    'editorReadWorking',
    [args: { cwd: string; filePath: string; ref: 'HEAD' | 'index' }],
    IpcResponse<EditorReadWorkingResult>
  >;
  /** A file at `hash` against its parent, or against `base` when given (a PR's merge-base). */
  'editor:readCommit': Invoke<
    'editorReadCommit',
    [args: { cwd: string; filePath: string; hash: string; base?: string }],
    IpcResponse<EditorReadCommitResult>
  >;
  'editor:writeWorking': Invoke<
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
  'editor:listCommits': Invoke<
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
  'editor:listFilesInCommit': Invoke<
    'editorListFilesInCommit',
    [args: { cwd: string; hash: string; base?: string }],
    IpcResponse<FileChange[]>
  >;
  'editor:listRepoFiles': Invoke<
    'editorListRepoFiles',
    [args: { cwd: string; source: { kind: 'working' } | { kind: 'commit'; hash: string } }],
    IpcResponse<RepoListing>
  >;
  /** One directory's entries, for a folder the tree lists lazily. */
  'editor:listDir': Invoke<
    'editorListDir',
    [args: { cwd: string; dirPath: string }],
    IpcResponse<DirEntry[]>
  >;
  /** The images a rendered preview names, each `paths` entry resolved from the
   *  document's folder (repo-relative, or absolute in a task's outside
   *  folder), as `data:` URIs or refusals, in order (`previewImages.ts`). */
  'editor:readImages': Invoke<
    'editorReadImages',
    [args: { cwd: string; paths: string[] }],
    IpcResponse<PreviewImage[]>
  >;
  /** A file's text at `base` (left) and on disk (right): a live PR view. */
  'editor:readAgainstBase': Invoke<
    'editorReadAgainstBase',
    [args: { cwd: string; filePath: string; base: string }],
    IpcResponse<EditorReadBranchResult>
  >;
  'editor:blame': Invoke<
    'editorBlame',
    [args: { cwd: string; filePath: string; ref: string | null }],
    IpcResponse<EditorBlameResult>
  >;
}
