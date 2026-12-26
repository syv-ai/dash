import { z } from 'zod';
import type { ConversationPage } from '../../conversation';
import { invoke, returns, type DomainContract } from './define';

const besideSchema = { sessionId: z.string(), offset: z.number().int().nonnegative() };

/** A task session's conversation, from its transcript file. */
export const conversationContract = {
  /** A stretch of it; null before the session has written any (`conversation:changed` says when to read on). */
  'conversation:read': invoke(
    [
      z.object({
        taskId: z.string().min(1),
        range: z.discriminatedUnion('at', [
          z.object({ at: z.literal('newest') }),
          z.object({ at: z.literal('before'), ...besideSchema }),
          z.object({ at: z.literal('after'), ...besideSchema }),
        ]),
      }),
    ],
    returns<ConversationPage | null>(),
  ),
} satisfies DomainContract<'conversation'>;
