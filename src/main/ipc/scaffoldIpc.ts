import { on } from './handle';
import { z } from 'zod';
import { existsSync, mkdirSync } from 'fs';
import { buildSourceCommand } from '@main/services/git';
import { getCloneMethod } from '@shared/cloneMethods';
import { broadcast } from '@main/utils/broadcast';
import {
  expandUserPath,
  repoNameFromUrl,
  uniqueFolderName,
  startScaffold,
  writeScaffold,
  resizeScaffold,
  killScaffold,
} from '@main/services/projects';

/** An interactive project generator (cookiecutter/copier) over its own pty channel. */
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
    (_event, args) => {
      const method = getCloneMethod(args.methodId);
      if (!method || !method.interactive) return;
      let parentDir: string;
      try {
        parentDir = expandUserPath(args.parentDir);
      } catch {
        broadcast('scaffold:exit', { sessionId: args.sessionId, exitCode: 1, resultPath: null });
        return;
      }
      if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
      const name = uniqueFolderName(parentDir, repoNameFromUrl(args.url));
      const built = buildSourceCommand(args.methodId, { url: args.url, parentDir, name });
      void startScaffold({
        sessionId: args.sessionId,
        command: built.command,
        cwd: built.cwd,
        detect: built.detect,
        dest: built.dest,
        cols: args.cols,
        rows: args.rows,
      });
    },
  );

  on(
    'scaffold:input',
    [z.looseObject({ sessionId: z.string(), data: z.string() })],
    (_event, { sessionId, data }) => writeScaffold(sessionId, data),
  );
  on(
    'scaffold:resize',
    [z.looseObject({ sessionId: z.string(), cols: z.number(), rows: z.number() })],
    (_event, { sessionId, cols, rows }) => resizeScaffold(sessionId, cols, rows),
  );
  on('scaffold:kill', [z.looseObject({ sessionId: z.string() })], (_event, { sessionId }) =>
    killScaffold(sessionId),
  );
}
