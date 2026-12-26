import { z } from 'zod';
import type {
  CallOutcome,
  ConversationBlock,
  ConversationEntry,
  CutText,
  FilePatch,
  ToolInput,
} from '@shared/conversation';

/*
 * One line of a session's transcript file, read for what it says. The file is
 * Claude Code's own: a line in a shape not known here draws nothing, and its
 * type is reported where the token totals read the same file (`jsonlParser`).
 */

/** The most of one text the window gets: a tool can print megabytes. */
const TEXT_LIMIT = 20_000;
const PATCH_LINES = 400;

const cutText = (text: string): CutText => ({
  text: text.slice(0, TEXT_LIMIT),
  cut: Math.max(0, text.length - TEXT_LIMIT),
});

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

const hunksSchema = z.array(z.looseObject({ lines: z.array(z.string()) }));
/** What an edit reports. */
const editSchema = z.looseObject({ structuredPatch: hunksSchema });
/** What a shell command that changed files reports. */
const shellEditSchema = z.looseObject({
  bashEditDiff: z.looseObject({
    files: z.array(z.looseObject({ filePath: z.string(), hunks: hunksSchema })),
  }),
});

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
  if (typeof content === 'string') return [{ kind: 'claude', text: cutText(content) }];
  return content.flatMap((block): ConversationBlock[] => {
    const text = textBlock.safeParse(block).data;
    if (text) return text.text.trim() ? [{ kind: 'claude', text: cutText(text.text) }] : [];
    const tool = toolUseBlock.safeParse(block).data;
    if (!tool) return [];
    return [
      { kind: 'tool', callId: tool.id, name: tool.name, input: toolInput(tool.name, tool.input) },
    ];
  });
}

/** The arguments that say what a call is about, the most telling first. */
const TITLE_KEYS = ['command', 'file_path', 'notebook_path', 'pattern', 'query', 'url', 'skill'];

const SHELLS = new Set(['Bash', 'PowerShell']);

function toolInput(tool: string, input: Record<string, unknown>): ToolInput {
  const command =
    SHELLS.has(tool) && typeof input.command === 'string' ? cutText(input.command) : null;
  const strings = Object.entries(input).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  const byKey = new Map(strings);
  const title =
    TITLE_KEYS.map((key) => byKey.get(key)).find(Boolean) ??
    byKey.get('description') ??
    strings[0]?.[1] ??
    '';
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
  return { title: title.trim().split('\n')[0]!.slice(0, 300), command, text: cutText(text) };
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
    return results.map((result) => ({
      kind: 'result',
      callId: result.tool_use_id,
      outcome: outcomeOf(result.is_error ?? false, line.toolDenialKind),
      output: cutText(withoutAnsi(plain(result.content ?? ''))),
      patches: patchesOf(line.toolUseResult),
    }));
  }
  // What Claude Code tells Claude on its own; another agent's message is the exception.
  if (line.isMeta && line.origin?.kind !== 'peer') return [];
  return saidBlocks(content, line.origin);
}

const outcomeOf = (isError: boolean, denial: string | undefined): CallOutcome =>
  denial === 'user-rejected' ? 'declined' : isError ? 'failed' : 'done';

function patchesOf(result: unknown): FilePatch[] {
  const patch = (file: string | null, hunks: z.output<typeof hunksSchema>): FilePatch => ({
    file,
    lines: hunks.flatMap((hunk) => hunk.lines).slice(0, PATCH_LINES),
  });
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
    return [{ kind: 'notice', text: summary, detail: result ? cutText(result) : null }];
  }
  if (text.startsWith('[Request interrupted')) {
    return [{ kind: 'notice', text: 'You interrupted Claude', detail: null }];
  }
  const command = tagged(text, 'command-name');
  if (command) return you([command, tagged(text, 'command-args')].filter(Boolean).join(' '));
  const shell = tagged(text, 'bash-input');
  if (shell !== undefined) return you(`! ${shell}`);
  const printed = printedText(text);
  if (printed !== null) return printed ? [{ kind: 'output', text: cutText(printed) }] : [];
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

function systemBlocks({ subtype, content }: Line): ConversationBlock[] {
  if (typeof content !== 'string') return [];
  if (subtype === 'local_command') return saidBlocks(content, undefined);
  return subtype === 'compact_boundary' || subtype === 'informational'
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
