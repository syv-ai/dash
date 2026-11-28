import { handle } from './handle';
import { sendTo } from '@main/utils/broadcast';
import { z } from 'zod';
import { errorResponse, ipcError } from './validate';
import { randomBytes } from 'crypto';
import { GitService, isWatching, startWatching, stopWatching } from '@main/services/git';
import { release, watchFor } from '@main/utils/senderWatches';
import { commitLinks } from '@main/services/review';
import type { ParserEvent } from '@main/services/git';

const activeCommits = new Map<string, { cancel: () => void }>();

export function registerGitIpc(): void {
  // Get full git status for a directory
  handle('git:getStatus', [z.string()], async (_event, cwd) => {
    const status = await GitService.getStatus(cwd);
    return { success: true, data: status };
  });

  // The unpushed commits and the upstream's tip
  handle('git:getUpstreamCommits', [z.string()], async (_event, cwd) => {
    return { success: true, data: await GitService.getUpstreamCommits(cwd) };
  });

  // Stage one or more files in a single git invocation
  handle(
    'git:stageFiles',
    [z.looseObject({ cwd: z.string(), filePaths: z.array(z.string()) })],
    async (_event, args) => {
      await GitService.stageFiles(args.cwd, args.filePaths);
      return { success: true };
    },
  );

  // Stage all files
  handle('git:stageAll', [z.string()], async (_event, cwd) => {
    await GitService.stageAll(cwd);
    return { success: true };
  });

  // Unstage one or more files in a single git invocation
  handle(
    'git:unstageFiles',
    [z.looseObject({ cwd: z.string(), filePaths: z.array(z.string()) })],
    async (_event, args) => {
      await GitService.unstageFiles(args.cwd, args.filePaths);
      return { success: true };
    },
  );

  // Unstage all files
  handle('git:unstageAll', [z.string()], async (_event, cwd) => {
    await GitService.unstageAll(cwd);
    return { success: true };
  });

  // Discard changes (tracked checkout + untracked unlinks) for one or more files
  handle(
    'git:discardFiles',
    [z.looseObject({ cwd: z.string(), filePaths: z.array(z.string()) })],
    async (_event, args) => {
      await GitService.discardFiles(args.cwd, args.filePaths);
      return { success: true };
    },
  );

  // Commit staged changes
  handle(
    'git:commit',
    [
      z.looseObject({
        cwd: z.string(),
        message: z.string(),
        allowEmpty: z.boolean().optional(),
      }),
    ],
    async (_event, args) => {
      await GitService.commit(args.cwd, args.message, { allowEmpty: args.allowEmpty });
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
        (parserEvent: ParserEvent) => {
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

  // Cancel an in-flight streamed commit (sends SIGTERM to the git child).
  handle(
    'git:commitCancel',
    [z.looseObject({ requestId: z.string() })],
    async (_event, { requestId }) => {
      const commit = activeCommits.get(requestId);
      if (!commit) return ipcError('No active commit with that id', 'NOT_FOUND');
      commit.cancel();
      return { success: true };
    },
  );

  // Push to remote
  handle('git:push', [z.string()], async (_event, cwd) => {
    await GitService.push(cwd);
    return { success: true };
  });

  // Check if a remote branch exists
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
      const branches = await GitService.fetchAndListBranches(cwd);
      return { success: true, data: branches };
    } catch (error) {
      // git's own first line says more than the wrapped exec error.
      const stderr = (error as { stderr?: string }).stderr?.split('\n')[0]?.trim();
      const failure = errorResponse(error);
      return stderr ? { ...failure, error: stderr } : failure;
    }
  });

  // Get commit graph for all branches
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

  // Get detailed info for a single commit
  handle(
    'git:getCommitDetail',
    [z.looseObject({ cwd: z.string(), hash: z.string() })],
    async (_event, args) => {
      const data = await GitService.getCommitDetail(args.cwd, args.hash);
      return { success: true, data };
    },
  );

  // A commit's forge pages (commit, author): cached once pushed.
  handle(
    'git:commitLinks',
    [z.looseObject({ cwd: z.string(), hash: z.string() })],
    async (_event, args) => {
      return { success: true, data: await commitLinks(args.cwd, args.hash) };
    },
  );

  // Watch a checkout's git internals for the page until it unwatches,
  // reloads or closes (`senderWatches`).
  handle('git:watch', [z.looseObject({ id: z.string(), cwd: z.string() })], async (event, args) => {
    const key = `git:${args.id}`;
    watchFor(event.sender, key, () => {
      startWatching(args.id, args.cwd);
      return () => stopWatching(args.id);
    });
    // A plain folder arms nothing: hold nothing, so the watch the page
    // sends once it has git starts it.
    if (!isWatching(args.id)) release(event.sender, key);
    return { success: true };
  });

  handle('git:unwatch', [z.string()], async (event, id) => {
    release(event.sender, `git:${id}`);
    return { success: true };
  });
}
