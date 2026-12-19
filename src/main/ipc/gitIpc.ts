import { handle } from './handle';
import { sendTo } from '@main/utils/broadcast';
import { z } from 'zod';
import { IpcError } from './validate';
import { shaSchema } from '@shared/ipc/contracts';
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
  handle('git:detect', [z.string()], async (_event, folderPath) => {
    return { success: true, data: await GitService.detectRepo(folderPath) };
  });

  handle('git:init', [z.string()], async (_event, folderPath) => {
    await GitService.init(folderPath);
    return { success: true };
  });

  handle('git:getStatus', [z.string()], async (_event, cwd) => {
    const status = await GitService.getStatus(cwd);
    return { success: true, data: status };
  });

  handle('git:getUpstreamCommits', [z.string()], async (_event, cwd) => {
    return { success: true, data: await GitService.getUpstreamCommits(cwd) };
  });

  handle(
    'git:index',
    [
      z.looseObject({
        cwd: z.string(),
        op: z.enum(['stage', 'unstage']),
        paths: z.union([z.array(z.string()), z.literal('all')]),
      }),
    ],
    async (_event, { cwd, op, paths }) => {
      if (op === 'stage') {
        await (paths === 'all' ? GitService.stageAll(cwd) : GitService.stageFiles(cwd, paths));
      } else {
        await (paths === 'all' ? GitService.unstageAll(cwd) : GitService.unstageFiles(cwd, paths));
      }
      return { success: true };
    },
  );

  // Discard changes (tracked checkout + untracked unlinks) for one or more files
  handle(
    'git:discardFiles',
    [z.looseObject({ cwd: z.string(), filePaths: z.array(z.string()) })],
    async (_event, args) => {
      await GitService.discardFiles(args.cwd, args.filePaths);
      return { success: true };
    },
  );

  // Start a streamed commit run. Parsed pre-commit/prek events arrive on
  // `git:commitEvent` keyed by requestId; the final event has `type: 'close'`.
  handle(
    'git:commitStart',
    [
      z.looseObject({
        cwd: z.string(),
        message: z.string(),
        allowEmpty: z.boolean().optional(),
      }),
    ],
    async (event, args) => {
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
      return { success: true, data: { requestId } };
    },
  );

  // Append a path to the repo's .gitignore (creates the file if missing).
  handle(
    'git:gitignoreAdd',
    [z.looseObject({ cwd: z.string(), filePath: z.string() })],
    async (_event, args) => {
      await GitService.addToGitignore(args.cwd, args.filePath);
      return { success: true };
    },
  );

  // Cancel an in-flight streamed commit (ends the git process tree).
  handle('git:commitCancel', [z.string()], async (_event, requestId) => {
    const commit = activeCommits.get(requestId);
    if (!commit) throw new IpcError('No active commit with that id', 'NOT_FOUND');
    commit.cancel();
    return { success: true };
  });

  handle('git:push', [z.string()], async (_event, cwd) => {
    await GitService.push(cwd);
    return { success: true };
  });

  handle(
    'git:remoteBranchExists',
    [z.looseObject({ cwd: z.string(), branch: z.string() })],
    async (_event, args) => {
      const exists = await GitService.remoteBranchExists(args.cwd, args.branch);
      return { success: true, data: exists };
    },
  );

  handle('git:currentBranch', [z.string()], async (_event, cwd) => {
    return { success: true, data: await GitService.getBranch(cwd) };
  });

  handle('git:listBranches', [z.string()], async (_event, cwd) => {
    try {
      return { success: true, data: await GitService.fetchAndListBranches(cwd) };
    } catch (error) {
      // git's own first line says more than the wrapped exec error.
      const stderr = (error as { stderr?: string }).stderr?.split('\n')[0]?.trim();
      throw stderr ? new Error(stderr) : error;
    }
  });

  handle('git:listKnownBranches', [z.string()], async (_event, cwd) => {
    const defaultBranch = await projectDefaultBranch(cwd);
    const branches = await GitService.listKnownBranches(cwd, defaultBranch?.ref);
    return { success: true, data: { branches, defaultBranch } };
  });

  handle(
    'git:getCommitGraph',
    [
      z.looseObject({
        cwd: z.string(),
        limit: z.number().optional(),
        skip: z.number().optional(),
      }),
    ],
    async (_event, args) => {
      const data = await GitService.getCommitGraph(args.cwd, args.limit, args.skip);
      return { success: true, data };
    },
  );

  handle(
    'git:getCommitDetail',
    [z.looseObject({ cwd: z.string(), hash: shaSchema })],
    async (_event, args) => {
      const data = await GitService.getCommitDetail(args.cwd, args.hash);
      return { success: true, data };
    },
  );

  // A commit's forge pages (commit, author): cached once pushed.
  handle(
    'git:commitLinks',
    [z.looseObject({ cwd: z.string(), hash: shaSchema })],
    async (_event, args) => {
      return { success: true, data: await commitLinks(args.cwd, args.hash) };
    },
  );
}
