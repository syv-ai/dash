import { handle } from './handle';
import { sendTo } from '@main/utils/broadcast';
import { z } from 'zod';
import { errorResponse, ipcError } from './validate';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { homedir } from 'os';
import { GitService, startWatching, stopWatching } from '@main/services/git';
import { commitLinks } from '@main/services/review';
import type { ParserEvent } from '@main/services/git';

const execFileAsync = promisify(execFile);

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

  // Start watching a directory for file changes
  handle(
    'git:watch',
    [z.looseObject({ id: z.string(), cwd: z.string() })],
    async (_event, args) => {
      startWatching(args.id, args.cwd);
      return { success: true };
    },
  );

  // Stop watching a directory
  handle('git:unwatch', [z.string()], async (_event, id) => {
    stopWatching(id);
    return { success: true };
  });

  // Clone a git repository
  handle('git:clone', [z.looseObject({ url: z.string() })], async (_event, args) => {
    const { url } = args;

    // Extract repo name from URL
    const urlPath = url.replace(/\.git$/, '').replace(/\/$/, '');
    let repoName = urlPath.split('/').pop() || 'repo';

    // Clone destination: ~/Dash/<repo-name>
    const dashDir = join(homedir(), 'Dash');
    if (!existsSync(dashDir)) {
      mkdirSync(dashDir, { recursive: true });
    }

    let targetDir = join(dashDir, repoName);
    if (existsSync(targetDir)) {
      const suffix = randomBytes(2).toString('hex');
      repoName = `${repoName}-${suffix}`;
      targetDir = join(dashDir, repoName);
    }

    await execFileAsync('git', ['clone', url, targetDir], {
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });

    return { success: true, data: { path: targetDir, name: repoName } };
  });

  // Get diff for a specific file
  handle(
    'git:getDiff',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string().optional(),
        staged: z.boolean().optional(),
        contextLines: z.number().optional(),
      }),
    ],
    async (_event, args) => {
      const diff = await GitService.getDiff(
        args.cwd,
        args.filePath,
        args.staged,
        args.contextLines,
      );
      return { success: true, data: diff };
    },
  );

  // Get diff for an untracked file
  handle(
    'git:getDiffUntracked',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        contextLines: z.number().optional(),
      }),
    ],
    async (_event, args) => {
      const diff = await GitService.getDiffUntracked(args.cwd, args.filePath, args.contextLines);
      return { success: true, data: diff };
    },
  );

  handle(
    'git:checkoutBranch',
    [z.looseObject({ cwd: z.string(), branch: z.string() })],
    async (_event, args) => {
      await GitService.checkoutBranch(args.cwd, args.branch);
      return { success: true };
    },
  );

  handle(
    'git:updateBranchToRemote',
    [z.looseObject({ cwd: z.string(), branch: z.string() })],
    async (_event, args) => {
      await GitService.updateBranchToRemote(args.cwd, args.branch);
      return { success: true };
    },
  );
}
