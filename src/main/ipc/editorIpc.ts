import { editorContract } from '@shared/ipc/contracts';
import { sendTo } from '@main/utils/broadcast';
import { release, watchFor } from '@main/utils/senderWatches';
import { implement } from './implement';
import type { WatchTopicDef } from './watchIpc';
import {
  listCommitFiles,
  listCommits,
  listCommitTree,
  listWorkingTree,
  searchCommits,
  searchFolderContents,
  workingTreeWatcher,
} from '@main/services/git';
import {
  blameFile,
  htmlPages,
  listDirectory,
  locateFile,
  readAgainstBase,
  readCommitFile,
  readPreviewImages,
  readWorking,
  writeWorking,
} from '@main/services/editor';

/** Entries under `cwd` coming, going or renamed (`editor:treeChanged`), watched while the page holds the folder. */
export const treeWatch: WatchTopicDef<'tree'> = {
  key: ({ cwd }) => `tree:${cwd}`,
  start: ({ cwd }) => {
    workingTreeWatcher.watch(cwd);
    return () => workingTreeWatcher.unwatch(cwd);
  },
};

/** A served page's hold, so that it ends with the window's page as a watch does. */
const pageKey = (address: string) => `htmlPage:${address}`;

export function registerEditorIpc(): void {
  implement(editorContract, {
    'editor:readWorking': (_event, args) => readWorking(args.cwd, args.filePath, args.ref),
    'editor:readCommit': (_event, args) =>
      readCommitFile(args.cwd, args.filePath, args.hash, args.base),
    'editor:blame': async (_event, args) => ({
      lines: await blameFile(args.cwd, args.filePath, args.ref),
    }),
    'editor:writeWorking': (_event, args) =>
      writeWorking(args.cwd, args.filePath, args.content, {
        mtimeMs: args.expectedMtimeMs,
        sizeBytes: args.expectedSizeBytes,
      }),
    'editor:listCommits': (_event, args) =>
      listCommits(args.cwd, { limit: args.limit, range: args.range }),
    'editor:listFilesInCommit': (_event, args) => listCommitFiles(args.cwd, args.hash, args.base),
    'editor:listRepoFiles': (_event, args) =>
      args.source.kind === 'working'
        ? listWorkingTree(args.cwd)
        : listCommitTree(args.cwd, args.source.hash),
    'editor:readImages': (_event, args) => readPreviewImages(args.cwd, args.paths),
    'editor:servePage': (event, { html, version, isHeard }) => {
      const address = htmlPages.serve(
        html,
        version,
        isHeard
          ? (address, said) => sendTo(event.sender, 'editor:pageSaid', { address, version, said })
          : null,
      );
      watchFor(event.sender, pageKey(address), () => () => htmlPages.drop(address));
      return { address };
    },
    'editor:dropPage': (event, { address }) => release(event.sender, pageKey(address)),
    'editor:searchFiles': (_event, args) => searchFolderContents(args.cwd, args.query, args.paths),
    'editor:searchCommits': (_event, args) =>
      searchCommits(args.cwd, args.query, { range: args.range, changes: args.changes }),
    'editor:listDir': (_event, args) => listDirectory(args.cwd, args.dirPath),
    'editor:locateFile': (_event, args) => locateFile(args.filePath, args.from, args.reported),
    'editor:readAgainstBase': (_event, args) => readAgainstBase(args.cwd, args.filePath, args.base),
  });
}
