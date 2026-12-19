import { on } from './handle';
import { z } from 'zod';
import { existsSync, mkdirSync } from 'fs';
import { buildSourceCommand } from '@main/services/git';
import { getCloneMethod } from '@shared/cloneMethods';
import { sendTo } from '@main/utils/broadcast';
import {
  expandUserPath,
  repoNameFromUrl,
  uniqueFolderName,
  startScaffold,
} from '@main/services/projects';
import { startCommandPty } from '@main/services/session';

/**
 * An interactive project generator (cookiecutter/copier) in a PTY the window
 * owns: its I/O is the PTY stream's (`pty:data:<id>`, `pty:input`,
 * `pty:resize`, `pty:kill`), its end `scaffold:exit`.
 */
export function registerScaffoldIpc(): void {
  on(
    'scaffold:start',
    [
      z.looseObject({
        sessionId: z.string(),
        methodId: z.string(),
        url: z.string(),
        parentDir: z.string(),
        cols: z.number(),
        rows: z.number(),
      }),
    ],
    (event, args) => {
      const method = getCloneMethod(args.methodId);
      if (!method || !method.interactive) return;
      let parentDir: string;
      try {
        parentDir = expandUserPath(args.parentDir);
      } catch {
        sendTo(event.sender, 'scaffold:exit', {
          sessionId: args.sessionId,
          exitCode: 1,
          resultPath: null,
        });
        return;
      }
      if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
      const name = uniqueFolderName(parentDir, repoNameFromUrl(args.url));
      const built = buildSourceCommand(args.methodId, { url: args.url, parentDir, name });
      void startScaffold(
        {
          sessionId: args.sessionId,
          command: built.command,
          cwd: built.cwd,
          detect: built.detect,
          dest: built.dest,
          cols: args.cols,
          rows: args.rows,
        },
        event.sender,
        { startPty: (options) => startCommandPty({ ...options, kind: 'scaffold' }) },
      );
    },
  );
}
