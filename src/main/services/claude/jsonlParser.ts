import {
  type ContentBlock,
  type MessageType,
  type ParsedSessionMessage,
  type ToolCallInfo,
  type ToolResultInfo,
  type TokenUsage,
} from '@shared/sessionTypes';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkTranscriptEntryType } from '@main/claudeContract/internalSchemas';
import { parseClaudeVersion } from '@main/claudeContract/claudeVersions';

export function extractToolCalls(content: ContentBlock[] | string): ToolCallInfo[] {
  if (typeof content === 'string') return [];

  const toolCalls: ToolCallInfo[] = [];
  for (const block of content) {
    if (block.type === 'tool_use' && block.id && block.name) {
      toolCalls.push({
        id: block.id,
        name: block.name,
        input: block.input ?? {},
      });
    }
  }
  return toolCalls;
}

export function extractToolResults(content: ContentBlock[] | string): ToolResultInfo[] {
  if (typeof content === 'string') return [];

  const results: ToolResultInfo[] = [];
  for (const block of content) {
    if (block.type === 'tool_result' && block.tool_use_id) {
      results.push({
        toolUseId: block.tool_use_id,
        content: block.content ?? '',
        isError: block.is_error ?? false,
      });
    }
  }
  return results;
}

/** The entry types Dash reads; the rest of TRANSCRIPT_ENTRY_TYPES (`attachment`) it skips. */
const READ_TYPES = new Set<MessageType>([
  'user',
  'assistant',
  'system',
  'summary',
  'file-history-snapshot',
  'queue-operation',
]);

/** Unknown entry types already reported, per Claude Code version: a
 *  transcript of thousands of lines reports each once. */
const reportedTypes = new Set<string>();

/** Report an entry type Claude Code added since Dash last looked (claudeContract). */
function noteEntryType(type: unknown, version: string | undefined): void {
  const key = `${String(version)}\0${String(type)}`;
  if (reportedTypes.has(key)) return;
  reportedTypes.add(key);
  const findings = checkTranscriptEntryType(type);
  if (findings.length === 0) return;
  reportFindings('transcript', findings, parseClaudeVersion(version)?.join('.') ?? 'unknown');
}

interface ChatHistoryEntry {
  uuid?: string;
  parentUuid?: string;
  type?: string;
  timestamp?: string;
  message?: {
    role?: string;
    content?: ContentBlock[] | string;
    usage?: TokenUsage;
    model?: string;
  };
  cwd?: string;
  gitBranch?: string;
  agentId?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  requestId?: string;
  userType?: string;
  version?: string;
}

export function parseJsonlLine(line: string): ParsedSessionMessage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let entry: ChatHistoryEntry;
  try {
    entry = JSON.parse(trimmed);
  } catch (err) {
    // Only a JSON-shaped line that fails is worth logging (an interrupted write).
    if (trimmed.startsWith('{')) {
      console.warn('[jsonlParser] failed to parse JSON-shaped line', { err });
    }
    return null;
  }

  if (!entry.uuid) return null;

  const type = entry.type as MessageType;
  if (!READ_TYPES.has(type)) {
    noteEntryType(entry.type, entry.version);
    return null;
  }

  let content: ContentBlock[] | string = '';
  let role: string | undefined;
  let usage: TokenUsage | undefined;
  let model: string | undefined;

  if (entry.type === 'user' || entry.type === 'assistant') {
    content = entry.message?.content ?? '';
    role = entry.message?.role;
    if (entry.type === 'assistant') {
      usage = entry.message?.usage;
      model = entry.message?.model;
    }
  }

  const toolCalls = extractToolCalls(content);
  const toolResults = extractToolResults(content);

  return {
    uuid: entry.uuid,
    parentUuid: entry.parentUuid ?? null,
    type,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    role,
    content,
    usage,
    model,
    cwd: entry.cwd,
    gitBranch: entry.gitBranch,
    agentId: entry.agentId,
    isSidechain: entry.isSidechain ?? false,
    isMeta: entry.isMeta ?? false,
    toolCalls,
    toolResults,
    requestId: entry.requestId,
    version: typeof entry.version === 'string' ? entry.version : undefined,
  };
}
