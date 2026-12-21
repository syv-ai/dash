import { sendTo } from '@main/utils/broadcast';
import { IpcError } from './validate';
import { gitContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { randomBytes } from 'crypto';
import {
  addToGitignore,
  streamGitCommit,
  detectRepo,
  discardFiles,
  fetchAndListBranches,
  getCommitDetail,
  getCommitGraph,
  getCurrentBranch,
  getGitStatus,
  getUpstreamCommits,
  gitStatusWatcher,
  initGitRepo,
  listKnownBranches,
  pushBranch,
  remoteBranchExists,
  stageAllChanges,
  stageFiles,
  unstageAllChanges,
  unstageFiles,
} from '@main/services/git';
import type { WatchTopicDef } from './watchIpc';
import { commitLinks } from '@main/services/review';
import { projectDefaultBranch, redetectProjectGitAt } from '@main/services/projects';
import type { HookEvent } from '@shared/git';

const activeCommits = new Map<string, { cancel: () => void }>();

/** A checkout's git internals, watched while the page holds them. */
export const gitWatch: WatchTopicDef<'git'> = {
  key: ({ id }) => `git:${id}`,
  start: ({ id, cwd }) => {
    gitStatusWatcher.watch(id, cwd);
    return () => gitStatusWatcher.unwatch(id);
  },
  // A plain folder arms nothing: hold nothing, so the hold the page sends
  // once it has git starts it.
  settled: ({ id }) => gitStatusWatcher.isWatched(id),
};

export function registerGitIpc(): void {
  implement(gitContract, {
    'git:detect': (_event, folderPath) => detectRepo(folderPath),
    'git:init': async (_event, folderPath) => {
      await initGitRepo(folderPath);
      await redetectProjectGitAt(folderPath);
    },
    'git:getStatus': (_event, cwd) => getGitStatus(cwd),
    'git:getUpstreamCommits': (_event, cwd) => getUpstreamCommits(cwd),
    'git:index': async (_event, { cwd, op, paths }) => {
      if (op === 'stage') {
        await (paths === 'all' ? stageAllChanges(cwd) : stageFiles(cwd, paths));
      } else {
        await (paths === 'all' ? unstageAllChanges(cwd) : unstageFiles(cwd, paths));
      }
    },
    'git:discardFiles': (_event, args) => discardFiles(args.cwd, args.filePaths),
    'git:gitignoreAdd': (_event, args) => addToGitignore(args.cwd, args.filePath),
    'git:commitStart': (event, args) => {
      const requestId = randomBytes(8).toString('hex');
      const wc = event.sender;
      const commit = streamGitCommit(
        args.cwd,
        args.message,
        { allowEmpty: args.allowEmpty },
        (parserEvent: HookEvent) => {
          sendTo(wc, 'git:commitEvent', { requestId, event: parserEvent });
        },
        (closeResult) => {
          activeCommits.delete(requestId);
          sendTo(wc, 'git:commitEvent', {
            requestId,
            event: { type: 'close', ...closeResult },
          });
        },
      );
      activeCommits.set(requestId, commit);
      return { requestId };
    },
    'git:commitCancel': (_event, requestId) => {
      const commit = activeCommits.get(requestId);
      if (!commit) throw new IpcError('No active commit with that id', 'NOT_FOUND');
      commit.cancel();
    },
    'git:push': (_event, cwd) => pushBranch(cwd),
    'git:remoteBranchExists': (_event, args) => remoteBranchExists(args.cwd, args.branch),
    'git:currentBranch': (_event, cwd) => getCurrentBranch(cwd),
    'git:listBranches': async (_event, cwd) => {
      try {
        return await fetchAndListBranches(cwd);
      } catch (error) {
        // git's own first line says more than the wrapped exec error.
        const stderr = (error as { stderr?: string }).stderr?.split('\n')[0]?.trim();
        throw stderr ? new Error(stderr) : error;
      }
    },
    'git:listKnownBranches': async (_event, cwd) => {
      const defaultBranch = await projectDefaultBranch(cwd);
      const branches = await listKnownBranches(cwd, defaultBranch?.ref);
      return { branches, defaultBranch };
    },
    'git:getCommitGraph': (_event, args) => getCommitGraph(args.cwd, args.limit, args.skip),
    'git:getCommitDetail': (_event, args) => getCommitDetail(args.cwd, args.hash),
    'git:commitLinks': (_event, args) => commitLinks(args.cwd, args.hash),
  });
}
