import { z } from 'zod';
import type {
  DirEntry,
  EditorBlameResult,
  EditorCommitListItem,
  EditorReadBranchResult,
  EditorReadCommitResult,
  EditorReadWorkingResult,
  EditorWriteResult,
  LocatedFile,
  PreviewImage,
  RepoListing,
} from '../../editor';
import type { FileChange } from '../../git';
import type { CommitSearch, FileContentSearch } from '../../search';
import { invoke, returns, send, type DomainContract } from './define';
import { searchQuery, shaSchema } from './schemas';

const cwd = z.string();
const filePath = z.string();

/** Which tree `editor:listRepoFiles` lists: the working copy or a commit's. */
const repoSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('working') }),
  z.object({ kind: z.literal('commit'), hash: shaSchema }),
]);

/** The diff editor: read and write working files and browse commits. */
export const editorContract = {
  'editor:readWorking': invoke(
    [z.object({ cwd, filePath, ref: z.enum(['HEAD', 'index']) })],
    returns<EditorReadWorkingResult>(),
  ),
  /** A file at `hash` against its parent, or against `base` when given (a PR's merge-base). */
  'editor:readCommit': invoke(
    [z.object({ cwd, filePath, hash: shaSchema, base: shaSchema.optional() })],
    returns<EditorReadCommitResult>(),
  ),
  'editor:writeWorking': invoke(
    [
      z.object({
        cwd,
        filePath,
        content: z.string(),
        expectedMtimeMs: z.number(),
        expectedSizeBytes: z.number(),
      }),
    ],
    returns<EditorWriteResult>(),
  ),
  /** HEAD's history, or with `range` the commits of `base..head` (two shas: a PR's). */
  'editor:listCommits': invoke(
    [
      z.object({
        cwd,
        limit: z.number().optional(),
        range: z.object({ base: shaSchema, head: shaSchema }).optional(),
      }),
    ],
    returns<EditorCommitListItem[]>(),
  ),
  'editor:listFilesInCommit': invoke(
    [z.object({ cwd, hash: shaSchema, base: shaSchema.optional() })],
    returns<FileChange[]>(),
  ),
  'editor:listRepoFiles': invoke(
    [z.object({ cwd, source: repoSourceSchema })],
    returns<RepoListing>(),
  ),
  /** One directory's entries, for a folder the tree lists lazily. */
  'editor:listDir': invoke([z.object({ cwd, dirPath: z.string() })], returns<DirEntry[]>()),
  /** The file a link's path names, in the first folder that has it: `reported`, a terminal
   *  program's word for where it is, then the `from` ones, which Dash knows (`locateFile.ts`). */
  'editor:locateFile': invoke(
    [z.object({ filePath, from: z.array(z.string()).min(1), reported: z.string().optional() })],
    returns<LocatedFile>(),
  ),
  /** The images a rendered preview names, each `paths` entry resolved from the
   *  document's folder (repo-relative, or absolute in a task's outside
   *  folder), as `data:` URIs or refusals, in order (`previewImages.ts`). */
  'editor:readImages': invoke(
    [z.object({ cwd, paths: z.array(z.string()) })],
    returns<PreviewImage[]>(),
  ),
  /** Serve an HTML document whose scripts may run, at an address of its own (`HtmlPages`), until
   *  `editor:dropPage` or the end of the page that asked. `version` is the asker's name for the
   *  file version it is, which `editor:pagesStopped` gives back. What a page that `isHeard` says
   *  comes as `editor:pageSaid`. */
  'editor:servePage': invoke(
    [z.object({ html: z.string(), version: z.string(), isHeard: z.boolean().optional() })],
    returns<{ address: string }>(),
  ),
  'editor:dropPage': send([z.object({ address: z.url() })]),
  /** A file's text at `base` (left) and on disk (right): a live PR view. */
  'editor:readAgainstBase': invoke(
    [z.object({ cwd, filePath, base: shaSchema })],
    returns<EditorReadBranchResult>(),
  ),
  /** The lines of `cwd`'s files holding `query` (a fixed string, case ignored); only `paths` when given.
   *  A newer search of the folder answers `SUPERSEDED` to the one before. */
  'editor:searchFiles': invoke(
    [z.object({ cwd, query: searchQuery, paths: z.array(z.string()).optional() })],
    returns<FileContentSearch>(),
  ),
  /** HEAD's commits (`range`'s when given) whose message or author holds `query`, and one a typed sha
   *  names; with `changes`, instead those whose diff adds or removes it (the newest 2,000 of HEAD). */
  'editor:searchCommits': invoke(
    [
      z.object({
        cwd,
        query: searchQuery,
        range: z.object({ base: shaSchema, head: shaSchema }).optional(),
        changes: z.boolean(),
      }),
    ],
    returns<CommitSearch>(),
  ),
  'editor:blame': invoke(
    [z.object({ cwd, filePath, ref: shaSchema.nullable() })],
    returns<EditorBlameResult>(),
  ),
} satisfies DomainContract<'editor'>;
