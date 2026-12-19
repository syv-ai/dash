import { sendTo } from '@main/utils/broadcast';
import { IpcError } from './validate';
import { gitContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { randomBytes } from 'crypto';
import {
  GitService,
  isGitStatusWatched,
  unwatchGitStatus,
  watchGitStatus,
} from '@main/services/git';
import type { WatchTopicDef } from './watchIpc';
import { commitLinks } from '@main/services/review';
import { projectDefaultBranch } from '@main/services/projects';
import type { HookEvent } from '@shared/git';

const activeCommits = new Map<string, { cancel: () => void }>();

/** A checkout's git internals, watched while the page holds them. */
export const gitWatch: WatchTopicDef<'git'> = {
  key: ({ id }) => `git:${id}`,
  start: ({ id, cwd }) => {
    watchGitStatus(id, cwd);
    return () => unwatchGitStatus(id);
  },
  // A plain folder arms nothing: hold nothing, so the hold the page sends
  // once it has git starts it.
  settled: ({ id }) => isGitStatusWatched(id),
};

export function registerGitIpc(): void {
  implement(gitContract, {
    'git:detect': (_event, folderPath) => GitService.detectRepo(folderPath),
    'git:init': (_event, folderPath) => GitService.init(folderPath),
    'git:getStatus': (_event, cwd) => GitService.getStatus(cwd),
    'git:getUpstreamCommits': (_event, cwd) => GitService.getUpstreamCommits(cwd),
    'git:index': async (_event, { cwd, op, paths }) => {
      if (op === 'stage') {
        await (paths === 'all' ? GitService.stageAll(cwd) : GitService.stageFiles(cwd, paths));
      } else {
        await (paths === 'all' ? GitService.unstageAll(cwd) : GitService.unstageFiles(cwd, paths));
      }
    },
    'git:discardFiles': (_event, args) => GitService.discardFiles(args.cwd, args.filePaths),
    'git:gitignoreAdd': (_event, args) => GitService.addToGitignore(args.cwd, args.filePath),
    'git:commitStart': (event, args) => {
      const requestId = randomBytes(8).toString('hex');
      const wc = event.sender;
      const commit = GitService.commitStreamed(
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
    'git:push': (_event, cwd) => GitService.push(cwd),
    'git:remoteBranchExists': (_event, args) =>
      GitService.remoteBranchExists(args.cwd, args.branch),
    'git:currentBranch': (_event, cwd) => GitService.getBranch(cwd),
    'git:listBranches': async (_event, cwd) => {
      try {
        return await GitService.fetchAndListBranches(cwd);
      } catch (error) {
        // git's own first line says more than the wrapped exec error.
        const stderr = (error as { stderr?: string }).stderr?.split('\n')[0]?.trim();
        throw stderr ? new Error(stderr) : error;
      }
    },
    'git:listKnownBranches': async (_event, cwd) => {
      const defaultBranch = await projectDefaultBranch(cwd);
      const branches = await GitService.listKnownBranches(cwd, defaultBranch?.ref);
      return { branches, defaultBranch };
    },
    'git:getCommitGraph': (_event, args) =>
      GitService.getCommitGraph(args.cwd, args.limit, args.skip),
    'git:getCommitDetail': (_event, args) => GitService.getCommitDetail(args.cwd, args.hash),
    'git:commitLinks': (_event, args) => commitLinks(args.cwd, args.hash),
  });
}
