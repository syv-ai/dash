import { z } from 'zod';
import { contextReport, isContextReport } from '@main/claudeContract/screenReader';
import { callTitle, shellCommand } from '@shared/conversation/callTitle';
import {
  cutText,
  type CallOutcome,
  type ConversationBlock,
  type ConversationEntry,
  type FilePatch,
  type TaskState,
  type Answer,
  type CutText,
  type ToolInput,
} from '@shared/conversation/transcript';
import { cutReply } from '@shared/conversation/widgets';

/*
 * One line of a session's transcript file, read for what it says. The file is
 * Claude Code's own: a line in a shape not known here draws nothing, and its
 * type is reported where the token totals read the same file (`jsonlParser`).
 */

const PATCH_LINES = 400;

const blockSchema = z.looseObject({ type: z.string() });
const contentSchema = z.union([z.string(), z.array(blockSchema)]);
type Content = z.output<typeof contentSchema>;

const originSchema = z.looseObject({
  kind: z.string(),
  name: z.string().optional(),
  body: z.string().optional(),
});

const lineSchema = z.looseObject({
  uuid: z.string(),
  parentUuid: z.string().nullish(),
  /** Set where a compaction starts a new chain: what it follows. */
  logicalParentUuid: z.string().nullish(),
  type: z.string(),
  /** ISO, in UTC. */
  timestamp: z.string().optional().catch(undefined),
  subtype: z.string().optional(),
  isMeta: z.boolean().optional(),
  isSidechain: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  origin: originSchema.optional(),
  /** On a line of Claude's that `--fork-session` or `/branch` copied: the session it was written in. */
  requestSessionId: z.string().optional().catch(undefined),
  message: z.looseObject({ id: z.string().optional(), content: contentSchema }).optional(),
  content: z.unknown().optional(),
  attachment: z
    .looseObject({
      type: z.string(),
      prompt: contentSchema.optional().catch(undefined),
      origin: originSchema.optional(),
    })
    .optional(),
  toolUseResult: z.unknown().optional(),
  /** Set on a call that wasn't let run; `user-rejected` when the person said no. */
  toolDenialKind: z.string().optional(),
});
type Line = z.output<typeof lineSchema>;

const hunksSchema = z.array(
  z.looseObject({
    newStart: z.number().optional().catch(undefined),
    lines: z.array(z.string()),
  }),
);
/** What an edit reports. */
const editSchema = z.looseObject({ structuredPatch: hunksSchema });
/** What a shell command that changed files reports. */
const shellEditSchema = z.looseObject({
  bashEditDiff: z.looseObject({
    files: z.array(z.looseObject({ filePath: z.string(), hunks: hunksSchema })),
  }),
});

/** What a call that only started a background task reports: a subagent, a shell command. */
const startedSchema = z.union([
  z.looseObject({ status: z.literal('async_launched'), agentId: z.string() }),
  z.looseObject({ backgroundTaskId: z.string() }),
]);
/** What a message to a subagent that had ended reports. */
const resumedSchema = z.looseObject({ resumedAgentId: z.string() });
/** What TaskStop reports. A shell command stopped by it is told of nowhere else. */
const stoppedSchema = z.looseObject({ task_id: z.string(), task_type: z.string() });

/** What Claude asks the person, and what a call that did reports: the answers by question, and what was added to one. */
const questionsSchema = z.looseObject({
  questions: z.array(z.looseObject({ question: z.string(), header: z.string() })),
});
const answersSchema = z.looseObject({
  answers: z.record(z.string(), z.string()),
  annotations: z
    .record(z.string(), z.looseObject({ notes: z.string().optional() }))
    .optional()
    .catch(undefined),
});
/** A plan, as it is asked leave for and as it was approved. */
const planSchema = z.looseObject({ plan: z.string() });

const textBlock = z.looseObject({ type: z.literal('text'), text: z.string() });
const toolUseBlock = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.record(z.string(), z.unknown()),
});
const toolResultBlock = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: contentSchema.optional(),
  is_error: z.boolean().optional(),
});

/** One transcript line as an entry; null for one that is no part of the conversation's chain. */
export function transcriptEntry(line: string): ConversationEntry | null {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  const { data } = lineSchema.safeParse(json);
  // A subagent's lines; its own file holds them too.
  if (!data || data.isSidechain) return null;
  return {
    id: data.uuid,
    parent: data.parentUuid ?? data.logicalParentUuid ?? null,
    message: (data.type === 'assistant' && data.message?.id) || null,
    at: Date.parse(data.timestamp ?? '') || null,
    blocks: blocksOf(data),
    copiedFrom: data.requestSessionId ?? null,
  };
}

function blocksOf(line: Line): ConversationBlock[] {
  switch (line.type) {
    case 'assistant':
      return assistantBlocks(line.message?.content ?? []);
    case 'user':
      return userBlocks(line);
    case 'attachment': {
      // Sent while Claude worked: it went in with the turn, not as a line of its own.
      const { type, prompt, origin } = line.attachment ?? {};
      return type === 'queued_command' && prompt ? saidBlocks(prompt, origin) : [];
    }
    case 'system':
      return systemBlocks(line);
    default:
      return [];
  }
}

function assistantBlocks(content: Content): ConversationBlock[] {
  if (typeof content === 'string') return [{ kind: 'claude', text: cutReply(content) }];
  return content.flatMap((block): ConversationBlock[] => {
    const text = textBlock.safeParse(block).data;
    if (text) return text.text.trim() ? [{ kind: 'claude', text: cutReply(text.text) }] : [];
    const tool = toolUseBlock.safeParse(block).data;
    if (!tool) return [];
    return [
      { kind: 'tool', callId: tool.id, name: tool.name, input: toolInput(tool.name, tool.input) },
    ];
  });
}

function toolInput(tool: string, input: Record<string, unknown>): ToolInput {
  const strings = Object.entries(input).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  const shell = shellCommand(tool, strings);
  const command = shell === undefined ? null : cutText(shell);
  const args = Object.entries(input).filter(([key]) => !command || key !== 'command');
  const only = !command && args.length === 1 && strings.length === 1;
  const text = only
    ? strings[0]![1]
    : args
        .map(([key, value]) => {
          const shown = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
          return shown.includes('\n') ? `${key}:\n${shown}` : `${key}: ${shown}`;
        })
        .join('\n');
  return { title: callTitle(strings), command, text: cutText(text), ...askedOf(tool, input) };
}

/** What a call puts to the person, for the two tools that do. */
function askedOf(tool: string, input: unknown): Pick<ToolInput, 'questions' | 'plan'> {
  if (tool === 'AskUserQuestion') {
    const { data } = questionsSchema.safeParse(input);
    return data
      ? {
          questions: data.questions.map(({ header, question }) => ({
            name: header,
            text: question,
          })),
        }
      : {};
  }
  return tool === 'ExitPlanMode' ? planOf(input) : {};
}

function planOf(from: unknown): { plan?: CutText } {
  const plan = planSchema.safeParse(from).data?.plan;
  return plan ? { plan: cutText(plan) } : {};
}

function answersOf(result: unknown): { answers?: Answer[] } {
  const { data } = answersSchema.safeParse(result);
  if (!data) return {};
  const answers = Object.entries(data.answers).map(([question, text]) => ({
    question,
    text,
    note: data.annotations?.[question]?.notes || null,
  }));
  return { answers };
}

function userBlocks(line: Line): ConversationBlock[] {
  const content = line.message?.content ?? '';
  if (line.isCompactSummary) {
    return [
      {
        kind: 'notice',
        text: 'Summary of the conversation so far',
        detail: cutText(plain(content)),
      },
    ];
  }
  const results =
    typeof content === 'string'
      ? []
      : content.flatMap((block) => toolResultBlock.safeParse(block).data ?? []);
  if (results.length) {
    return [
      ...results.map(
        (result): ConversationBlock => ({
          kind: 'result',
          callId: result.tool_use_id,
          outcome: outcomeOf(result.is_error ?? false, line.toolDenialKind),
          output: cutText(withoutAnsi(plain(result.content ?? ''))),
          patches: patchesOf(line.toolUseResult),
          taskId: startedTask(line.toolUseResult),
          ...answersOf(line.toolUseResult),
          ...planOf(line.toolUseResult),
        }),
      ),
      ...taskWord(line.toolUseResult),
      // What the person added as they let the call run.
      ...saidBlocks(besideResults(content), line.origin),
    ];
  }
  if (line.isMeta && isContextReport(plain(content))) {
    const text = plain(content).trim();
    return [{ kind: 'context', text: cutText(text), report: contextReport(text) }];
  }
  // What Claude Code tells Claude on its own; another agent's message is the exception.
  if (line.isMeta && line.origin?.kind !== 'peer') return [];
  return saidBlocks(content, line.origin);
}

const besideResults = (content: Content): Content =>
  typeof content === 'string' ? '' : content.filter(({ type }) => type === 'text');

const outcomeOf = (isError: boolean, denial: string | undefined): CallOutcome =>
  denial === 'user-rejected' ? 'declined' : isError ? 'failed' : 'done';

function startedTask(result: unknown): string | null {
  const started = startedSchema.safeParse(result).data;
  if (!started) return null;
  return 'agentId' in started ? (started.agentId as string) : (started.backgroundTaskId as string);
}

/** What a call's result says of a task another call started. */
function taskWord(result: unknown): ConversationBlock[] {
  const resumed = resumedSchema.safeParse(result).data;
  if (resumed) return [{ kind: 'task', taskId: resumed.resumedAgentId, state: 'running' }];
  const stopped = stoppedSchema.safeParse(result).data;
  return stopped ? [{ kind: 'task', taskId: stopped.task_id, state: 'stopped' }] : [];
}

/** The line of the file as it is now where a hunk's first change stands. */
function firstChange(hunk: z.output<typeof hunksSchema>[number] | undefined): number | null {
  if (hunk?.newStart === undefined) return null;
  return (
    hunk.newStart +
    Math.max(
      0,
      hunk.lines.findIndex((line) => !line.startsWith(' ')),
    )
  );
}

function patchesOf(result: unknown): FilePatch[] {
  const patch = (file: string | null, hunks: z.output<typeof hunksSchema>): FilePatch => {
    const lines = hunks.flatMap((hunk) => hunk.lines);
    const count = (mark: string) => lines.filter((line) => line.startsWith(mark)).length;
    return {
      file,
      lines: lines.slice(0, PATCH_LINES),
      add: count('+'),
      del: count('-'),
      at: firstChange(hunks[0]),
    };
  };
  const edit = editSchema.safeParse(result).data;
  const patches = edit
    ? [patch(null, edit.structuredPatch)]
    : (shellEditSchema.safeParse(result).data?.bashEditDiff.files ?? []).map((changed) =>
        patch(changed.filePath, changed.hunks),
      );
  return patches.filter(({ lines }) => lines.length);
}

const tagged = (text: string, tag: string) =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim();

/** `text` without the tags Claude Code puts round a long paste, each on lines of its own. */
const withoutPasteTags = (text: string) =>
  text.includes('<pasted_content ')
    ? text.replace(/\n{0,2}<\/?pasted_content id="\w+">\n?/g, '\n').replace(/^\n|\n$/g, '')
    : text;

const TASK_ENDS: Record<string, TaskState> = { completed: 'done', failed: 'failed' };

/**
 * What a notification says of its tasks. One with no status tells of a task
 * that runs: an event of it, or that it was started again. It may name several,
 * and need not name the call; a task's id is always there.
 */
function notified(text: string): ConversationBlock[] {
  // What follows is the task's own words, which may hold anything.
  const head = text.split('<summary>')[0]!;
  const status = tagged(head, 'status');
  const state = status === undefined ? 'running' : (TASK_ENDS[status] ?? 'stopped');
  return [...head.matchAll(/<task-id>([^<]*)<\/task-id>/g)].map(([, taskId]) => ({
    kind: 'task',
    taskId: taskId!,
    state,
  }));
}

/** A message to Claude: the person's, or one Dash, an agent or a background task sent. */
function saidBlocks(
  content: Content,
  origin: z.output<typeof originSchema> | undefined,
): ConversationBlock[] {
  const text = plain(content);
  if (origin?.kind === 'peer') {
    const from = origin.name ? `Message from ${origin.name}` : 'Message from another session';
    return [{ kind: 'notice', text: from, detail: cutText(origin.body ?? text) }];
  }
  if (text.startsWith('<task-notification>')) {
    const summary = tagged(text, 'summary') ?? 'A background task reported';
    const result = tagged(text, 'result');
    return [
      { kind: 'notice', text: summary, detail: result ? cutText(result) : null },
      ...notified(text),
    ];
  }
  if (text.startsWith('[Request interrupted')) {
    return [{ kind: 'notice', text: 'You interrupted Claude', detail: null }];
  }
  const command = tagged(text, 'command-name');
  if (command) return you([command, tagged(text, 'command-args')].filter(Boolean).join(' '));
  const shell = tagged(text, 'bash-input');
  if (shell !== undefined) return you(`! ${shell}`);
  const printed = printedText(text);
  if (printed !== null) {
    const of = text.startsWith('<bash') ? 'shell' : 'command';
    return printed && !SAYS_NOTHING.test(printed.trim())
      ? [{ kind: 'output', of, text: cutText(printed) }]
      : [];
  }
  const images =
    typeof content === 'string' ? 0 : content.filter(({ type }) => type === 'image').length;
  const said = withoutPasteTags(text);
  return said.trim() || images ? you(said, images) : [];
}

const you = (text: string, images = 0): ConversationBlock[] => [
  { kind: 'you', text: cutText(text), images },
];

/** What a command printed, both its streams; null for a text that is no command's output. */
function printedText(text: string): string | null {
  if (!/^<(local-command|bash)-(stdout|stderr)>/.test(text)) return null;
  const streams = ['local-command-stdout', 'local-command-stderr', 'bash-stdout', 'bash-stderr'];
  return withoutAnsi(
    streams
      .map((tag) => tagged(text, tag))
      .filter(Boolean)
      .join('\n'),
  );
}

/**
 * All that some commands print: that there was nothing, or that the person closed
 * their dialog and changed nothing. Each closes in words of its own (2.1.358).
 */
const SAYS_NOTHING = new RegExp(
  `^(?:${[
    '\\(no content\\)',
    'Cancelled',
    'No changes',
    'Closed memory',
    'Login interrupted',
    'Did not add a working directory',
    'Kept model as .{1,80}',
    'Auto-compact window .{1,80} unchanged: .{1,80}',
    '\\p{Lu}[\\p{L} ]{0,40} (?:dismissed|cancelled|panel closed)',
  ].join('|')})\\.?$`,
  'u',
);

/** `bridge_status`: Remote Control is on, and where; all that `/remote-control` prints. */
const NOTICES = new Set(['compact_boundary', 'informational', 'bridge_status']);

function systemBlocks({ subtype, content }: Line): ConversationBlock[] {
  if (typeof content !== 'string') return [];
  if (subtype === 'local_command') return saidBlocks(content, undefined);
  return subtype !== undefined && NOTICES.has(subtype)
    ? [{ kind: 'notice', text: content, detail: null }]
    : [];
}

/** A content's text, its blocks on lines of their own. */
function plain(content: Content): string {
  if (typeof content === 'string') return content;
  return content.flatMap((block) => textBlock.safeParse(block).data?.text ?? []).join('\n');
}

// eslint-disable-next-line no-control-regex -- the escape character is what it looks for
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const withoutAnsi = (text: string) => text.replace(ANSI, '');
