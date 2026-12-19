import { z } from 'zod';
import { send, type DomainContract } from './define';

/** New Project's interactive generators, run in a PTY the window owns. */
export const scaffoldContract = {
  /**
   * Run an interactive project generator (cookiecutter/copier) in a PTY the
   * window owns: its I/O is the PTY stream's, its end `scaffold:exit`.
   */
  'scaffold:start': send([
    z.object({
      sessionId: z.string(),
      methodId: z.string(),
      url: z.string(),
      parentDir: z.string(),
      cols: z.number(),
      rows: z.number(),
    }),
  ]),
} satisfies DomainContract<'scaffold'>;
