import { z } from 'zod';
import type { Artifact } from '../../conversation/artifact';
import type { ConversationPage } from '../../conversation/transcript';
import type { PanelAction } from '../../conversation/dock';
import type { PanePress } from '../../conversation/pane';
import type { Message } from '../../message';
import type { SessionNames } from '../../slashCommands';
import { invoke, returns, type DomainContract } from './define';

const besideSchema = { sessionId: z.string(), offset: z.number().int().nonnegative() };

const taskId = z.string().min(1);

const at = z.number().int().nonnegative();
const messageSchema = z.object({
  text: z.string().min(1),
  pasted: z.array(z.object({ start: at, end: at })).readonly(),
}) satisfies z.ZodType<Message>;

const panelActionSchema = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('pick'),
    keys: z.array(z.string()).min(1),
    note: z.string().optional(),
    label: z.string().optional(),
    own: z.string().optional(),
  }),
  z.object({ do: z.literal('open'), key: z.string(), label: z.string() }),
  z.object({ do: z.literal('enter'), text: z.string() }),
  z.object({ do: z.literal('cancel') }),
  z.object({ do: z.literal('tab'), name: z.string().min(1) }),
  z.object({ do: z.literal('search'), text: z.string() }),
  z.object({
    do: z.literal('press'),
    chord: z.string().min(1),
    option: z.string().optional(),
  }),
  z.object({
    do: z.literal('use'),
    item: z.object({
      kind: z.enum(['row', 'field', 'fieldOption', 'choice']),
      label: z.string(),
      nth: at,
    }),
    chord: z.string().min(1),
  }),
  z.object({ do: z.literal('slide'), to: z.number().int().positive() }),
  z.object({ do: z.literal('type'), text: z.string().min(1) }),
]) satisfies z.ZodType<PanelAction>;

const panePressSchema = z.object({
  lines: z.array(z.string()),
  at,
}) satisfies z.ZodType<PanePress>;

/**
 * A task session's conversation, from its transcript file, and the person's
 * input to it. Its dock comes as `conversation:dock` while the page watches the
 * conversation. An input answers once the session took it, else fails:
 * PROMPT_OPEN, STALE or NOT_TAKEN, with nothing submitted.
 */
export const conversationContract = {
  /** A stretch of it; null before the session has written any (`conversation:changed` says when to read on). */
  'conversation:read': invoke(
    [
      z.object({
        taskId,
        range: z.discriminatedUnion('at', [
          z.object({ at: z.literal('newest') }),
          z.object({ at: z.literal('before'), ...besideSchema }),
          z.object({ at: z.literal('after'), ...besideSchema }),
        ]),
      }),
    ],
    returns<ConversationPage | null>(),
  ),
  /** The artifacts of the session's conversation, the latest first, the detached ones among them. */
  'conversation:artifacts': invoke([z.object({ taskId })], returns<Artifact[]>()),
  /** Take an artifact off the conversation, until it is published or attached there again. */
  'conversation:detachArtifact': invoke([z.object({ taskId, url: z.string().min(1) })]),
  /** What an artifact its conversation doesn't name is called, as another session of the task has it. */
  'conversation:artifactTitle': invoke(
    [z.object({ taskId, url: z.string() })],
    returns<string | null>(),
  ),
  /** The session whose conversation the task's own is to begin as a copy of; null once it has it, or for none. */
  'conversation:copyToCome': invoke([z.object({ taskId })], returns<string | null>()),
  /** The task whose session it is; null for one Dash has none of. */
  'conversation:taskOfSession': invoke(
    [z.object({ sessionId: z.string().min(1) })],
    returns<string | null>(),
  ),
  /** What `/` and `@` can name in the message box, but for files (`editor:listRepoFiles`). */
  'conversation:names': invoke([z.object({ taskId })], returns<SessionNames>()),
  /** Attach again, after its session stopped or its client went. */
  'conversation:reopen': invoke([z.object({ taskId })]),
  /** Send a message; mid-turn Claude Code queues it. */
  'conversation:send': invoke([messageSchema.extend({ taskId })]),
  /** What the person sent in its folder before, newest first, this session's ahead of any other's. */
  'conversation:history': invoke([z.object({ taskId })], returns<Message[]>()),
  /** Take back what is queued: it comes as the dock's `draft`; nothing when nothing is. */
  'conversation:takeBack': invoke([z.object({ taskId })]),
  /** Act on the panel the dock had as `rev`. */
  'conversation:act': invoke([
    z.object({ taskId, rev: z.number().int(), action: panelActionSchema }),
  ]),
  /** Open the panel of what runs in the background and goes by `words` (a script's command, what a subagent is for); their list where several could be it. */
  'conversation:showRunning': invoke([z.object({ taskId, words: z.string() })]),
  /** Stop the turn that runs; nothing when none does. */
  'conversation:interrupt': invoke([z.object({ taskId })]),
  /** Go on to the next permission mode. */
  'conversation:cycleMode': invoke([z.object({ taskId })]),
  /** Press a button in the pane a mod has open; STALE once that is another than the person saw. */
  'conversation:pressInPane': invoke([z.object({ taskId, press: panePressSchema })]),
} satisfies DomainContract<'conversation'>;
