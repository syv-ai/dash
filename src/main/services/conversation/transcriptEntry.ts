import { contextReport, isContextReport } from '@main/claudeContract/screenReader';
import {
  answersSchema,
  ASK_TOOL,
  backgroundedSchema,
  checkTranscriptLine,
  editSchema,
  isInterruption,
  launchedSchema,
  LOCAL_COMMAND,
  NOTICES,
  PEER,
  PLAN_TOOL,
  planSchema,
  printedText,
  questionsSchema,
  QUEUED_MESSAGE,
  REFUSED_BY_PERSON,
  reportTranscriptDrift,
  resumedSchema,
  saysNothing,
  shellEditSchema,
  stoppedSchema,
  taskNotification,
  textBlock,
  toolResultBlock,
  toolUseBlock,
  typedCommand,
  typedShell,
  withoutPasteTags,
  type Content,
  type Hunks,
  type Line,
  type Origin,
} from '@main/claudeContract/transcript';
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
 * Claude Code's own: what is in a shape not known here draws nothing and is
 * reported, an unknown type of line where the token totals read the same file
 * (`jsonlParser`).
 */

const PATCH_LINES = 400;

/** One transcript line as an entry; null for one that is no part of the conversation's chain. */
export function transcriptEntry(line: string): ConversationEntry | null {
  let json: { version?: unknown } | null;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  const { line: data, findings } = checkTranscriptLine(json);
  reportTranscriptDrift(findings, json?.version);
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
      return type === QUEUED_MESSAGE && prompt ? saidBlocks(prompt, origin) : [];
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
  if (tool === ASK_TOOL) {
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
  return tool === PLAN_TOOL ? planOf(input) : {};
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
  if (line.isMeta && line.origin?.kind !== PEER) return [];
  return saidBlocks(content, line.origin);
}

const besideResults = (content: Content): Content =>
  typeof content === 'string' ? '' : content.filter(({ type }) => type === 'text');

const outcomeOf = (isError: boolean, denial: string | undefined): CallOutcome =>
  denial === REFUSED_BY_PERSON ? 'declined' : isError ? 'failed' : 'done';

/** The background task a call only started: a subagent, a shell command. */
const startedTask = (result: unknown): string | null =>
  launchedSchema.safeParse(result).data?.agentId ??
  backgroundedSchema.safeParse(result).data?.backgroundTaskId ??
  null;

/** What a call's result says of a task another call started. */
function taskWord(result: unknown): ConversationBlock[] {
  const resumed = resumedSchema.safeParse(result).data;
  if (resumed) return [{ kind: 'task', taskId: resumed.resumedAgentId, state: 'running' }];
  const stopped = stoppedSchema.safeParse(result).data;
  return stopped ? [{ kind: 'task', taskId: stopped.task_id, state: 'stopped' }] : [];
}

/** The line of the file as it is now where a hunk's first change stands. */
function firstChange(hunk: Hunks[number] | undefined): number | null {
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
  const patch = (file: string | null, hunks: Hunks): FilePatch => {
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

const TASK_ENDS: Record<string, TaskState> = { completed: 'done', failed: 'failed' };

/** A message to Claude: the person's, or one Dash, an agent or a background task sent. */
function saidBlocks(content: Content, origin: Origin | undefined): ConversationBlock[] {
  const text = plain(content);
  if (origin?.kind === PEER) {
    const from = origin.name ? `Message from ${origin.name}` : 'Message from another session';
    return [{ kind: 'notice', text: from, detail: cutText(origin.body ?? text) }];
  }
  const notification = taskNotification(text);
  if (notification) {
    const { summary = 'A background task reported', result, taskIds, status } = notification;
    const state = status === undefined ? 'running' : (TASK_ENDS[status] ?? 'stopped');
    return [
      { kind: 'notice', text: summary, detail: result ? cutText(result) : null },
      ...taskIds.map((taskId): ConversationBlock => ({ kind: 'task', taskId, state })),
    ];
  }
  if (isInterruption(text)) {
    return [{ kind: 'notice', text: 'You interrupted Claude', detail: null }];
  }
  const command = typedCommand(text);
  if (command) return you(command);
  const shell = typedShell(text);
  if (shell !== null) return you(`! ${shell}`);
  const output = printedText(text);
  if (output) {
    const printed = withoutAnsi(output.text);
    return printed && !saysNothing(printed)
      ? [{ kind: 'output', of: output.of, text: cutText(printed) }]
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

function systemBlocks({ subtype, content }: Line): ConversationBlock[] {
  if (typeof content !== 'string') return [];
  if (subtype === LOCAL_COMMAND) return saidBlocks(content, undefined);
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
