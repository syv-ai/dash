import { z } from 'zod';
import { MAX_URL_LENGTH, type LinkOutcome } from '../../links';
import { invoke, returns, type DomainContract } from './define';

/** Links leaving Dash: main classifies each itself and is the only one to reach the OS, so the renderer can't change what opens. */
export const linksContract = {
  /**
   * Only an id crosses for the task whose worktree a file link may open in:
   * main reads its path, so the renderer never names that root. `text` is what
   * the link showed, which main asks about when it names another target.
   */
  'links:open': invoke(
    [
      z.object({
        url: z.string(),
        taskId: z.string().optional(),
        // One past a link's length: the renderer cuts a longer text there, which main then asks about.
        text: z
          .string()
          .max(MAX_URL_LENGTH + 1)
          .optional(),
      }),
    ],
    returns<LinkOutcome>(),
  ),
  /** Runs what a `confirm` outcome asked about, once, if the link still leads there. */
  'links:confirm': invoke([z.object({ ticket: z.string() })], returns<LinkOutcome>()),
} satisfies DomainContract<'links'>;
