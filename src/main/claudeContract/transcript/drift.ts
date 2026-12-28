import type { z } from 'zod';
import { checkShape, under } from '../check';
import { parseClaudeVersion } from '../claudeVersions';
import { reportFindings } from '../driftReporter';
import { driftValue, type DriftFinding } from '../types';
import {
  lineSchema,
  textBlock,
  toolResultBlock,
  toolUseBlock,
  type Content,
  type Line,
} from './line';
import {
  answersSchema,
  artifactDeletedSchema,
  ASK_TOOL,
  backgroundedSchema,
  editSchema,
  launchedSchema,
  PLAN_TOOL,
  planSchema,
  questionsSchema,
  resumedSchema,
  shellEditSchema,
  stoppedSchema,
} from './tools';

/** The line types the conversation is read from; one that is unknown is `checkTranscriptEntryType`'s to report. */
const READ_TYPES: ReadonlySet<unknown> = new Set(['user', 'assistant', 'system', 'attachment']);

const KNOWN_BLOCKS: ReadonlySet<string> = new Set([
  'text',
  'image',
  'tool_use',
  'tool_result',
  // Nothing is drawn for the rest (platform.claude.com/docs/en/api/beta/messages/create).
  'thinking',
  'redacted_thinking',
  'document',
  'search_result',
  'server_tool_use',
  'web_search_tool_result',
  'web_fetch_tool_result',
  'advisor_tool_result',
  'code_execution_tool_result',
  'bash_code_execution_tool_result',
  'text_editor_code_execution_tool_result',
  'tool_search_tool_result',
  'mcp_tool_use',
  'mcp_tool_result',
  'mcp_tool_listing',
  'container_upload',
  'compaction',
  'fallback',
  // In a tool's result.
  'tool_reference',
  'browser_state',
]);

/** The blocks something is drawn of. */
const READ_BLOCKS: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  ['text', textBlock],
  ['tool_use', toolUseBlock],
  ['tool_result', toolResultBlock],
]);

/** A result's schemas, each by the keys that no other tool's result has. */
const RESULTS: readonly [keys: readonly string[], schema: z.ZodType][] = [
  [['structuredPatch'], editSchema],
  [['bashEditDiff'], shellEditSchema],
  [['backgroundTaskId'], backgroundedSchema],
  [['resumedAgentId'], resumedSchema],
  [['task_id', 'task_type'], stoppedSchema],
  [['questions'], questionsSchema],
  [['answers'], answersSchema],
  [['plan'], planSchema],
  [['artifact_delete'], artifactDeletedSchema],
];

const ASKING: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  [ASK_TOOL, questionsSchema],
  [PLAN_TOOL, planSchema],
]);

/** A transcript line, parsed from its JSON, or null for what is none; and what in it is unlike what Dash reads. */
export function checkTranscriptLine(raw: unknown): { line: Line | null; findings: DriftFinding[] } {
  const line = lineSchema.safeParse(raw).data ?? null;
  const isRead = isObject(raw) && READ_TYPES.has(raw.type);
  if (!isRead) return { line, findings: [] };
  if (!line) return { line, findings: checkShape(lineSchema, raw) };
  return {
    line,
    findings: [
      ...checkContent('message.content', line.message?.content),
      ...checkContent('attachment.prompt', line.attachment?.prompt),
      ...checkResult(line.toolUseResult),
    ],
  };
}

function checkContent(path: string, content: Content | undefined): DriftFinding[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block): DriftFinding[] => {
    if (!KNOWN_BLOCKS.has(block.type)) {
      const value = driftValue(block.type);
      return [{ kind: 'unknown-enum-value', path: `${path}[].type`, ...(value && { value }) }];
    }
    const schema = READ_BLOCKS.get(block.type);
    const unlike = schema ? checkShape(schema, block) : [];
    if (unlike.length) return under(`${path}[]`, unlike);
    const call = toolUseBlock.safeParse(block).data;
    if (call) return under(`${path}[].input`, checkInput(call.name, call.input));
    return checkContent(`${path}[].content`, toolResultBlock.safeParse(block).data?.content);
  });
}

/** A field that is missing is no drift here: Claude may leave one out, and is then refused the call. */
function checkInput(tool: string, input: unknown): DriftFinding[] {
  const schema = ASKING.get(tool);
  return schema ? checkShape(schema, input).filter(({ kind }) => kind !== 'missing-field') : [];
}

/** Null is a tool's way to say it has none, as a plan's; a failed call's result is a string. */
function checkResult(result: unknown): DriftFinding[] {
  if (!isObject(result)) return [];
  const schemas = RESULTS.flatMap(([keys, schema]) =>
    keys.some((key) => result[key] != null) ? [schema] : [],
  );
  // A workflow is launched too, and has a `taskId` for an agent's.
  if (result.status === 'async_launched' && !('taskId' in result)) schemas.push(launchedSchema);
  return under(
    'toolUseResult',
    schemas.flatMap((schema) => checkShape(schema, result)),
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What was reported, per Claude Code version. */
const reported = new Set<string>();

/** Report what is unlike in a transcript, each once per version in a run: the same is on thousands of lines. */
export function reportTranscriptDrift(findings: readonly DriftFinding[], version: unknown): void {
  if (!findings.length) return;
  const from = (typeof version === 'string' && parseClaudeVersion(version)?.join('.')) || 'unknown';
  const fresh = findings.filter(({ kind, path, value }) => {
    const key = [from, kind, path, value].join('\0');
    return !reported.has(key) && reported.add(key);
  });
  reportFindings('transcript', fresh, from);
}
