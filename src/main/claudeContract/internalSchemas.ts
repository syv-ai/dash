import { z } from 'zod';
import { parseClaudeVersion } from './claudeVersions';
import { checkShape, under } from './check';
import { driftValue, type DriftFinding } from './types';

/**
 * Claude Code's internal files Dash reads: a job's `state.json`, the session
 * registry (`sessions/<pid>.json`) and transcript lines. None is a documented
 * interface and each release adds keys, so these checks are loose: only the
 * fields Dash reads are checked, and new fields don't report.
 */

const opt = <T extends z.ZodType>(t: T) => t.optional();

/** A remote-control bridge's id in `state.json`; its claude.ai link names the
 *  captured part after `session_` (2.1.353). */
export const BRIDGE_ID = /^cse_([A-Za-z0-9]+)$/;

/**
 * The `state.json` fields Dash reads: `cliVersion`, a session's version where
 * its executable doesn't name one (absent before the first turn, which doesn't
 * report), `respawnFlags`, which name the settings file the job starts on, and
 * `bridgeSessionId`, present while remote control is on, `createdAt`,
 * `resumeSessionId`, the session its next wake resumes, and `intent`, the prompt
 * it was dispatched with, in session `sessionId`.
 */
export function checkJobState(raw: unknown): DriftFinding[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return [{ kind: 'wrong-type', path: '$' }];
  }
  const {
    cliVersion: v,
    respawnFlags,
    bridgeSessionId: bridge,
    createdAt,
    resumeSessionId,
    intent,
  } = raw as Record<string, unknown>;
  const findings: DriftFinding[] = [];
  if (v !== undefined) {
    if (typeof v !== 'string') findings.push({ kind: 'wrong-type', path: 'cliVersion' });
    else if (!parseClaudeVersion(v))
      findings.push({ kind: 'unparseable-output', path: 'cliVersion' });
  }
  if (
    respawnFlags !== undefined &&
    !(Array.isArray(respawnFlags) && respawnFlags.every((f) => typeof f === 'string'))
  ) {
    findings.push({ kind: 'wrong-type', path: 'respawnFlags' });
  }
  if (createdAt !== undefined && Number.isNaN(Date.parse(String(createdAt)))) {
    findings.push({ kind: 'unparseable-output', path: 'createdAt' });
  }
  if (resumeSessionId !== undefined && typeof resumeSessionId !== 'string') {
    findings.push({ kind: 'wrong-type', path: 'resumeSessionId' });
  }
  if (intent !== undefined && typeof intent !== 'string') {
    findings.push({ kind: 'wrong-type', path: 'intent' });
  }
  if (bridge !== undefined) {
    if (typeof bridge !== 'string') findings.push({ kind: 'wrong-type', path: 'bridgeSessionId' });
    else if (!BRIDGE_ID.test(bridge)) {
      findings.push({ kind: 'unparseable-output', path: 'bridgeSessionId' });
    }
  }
  return findings;
}

/** The registry fields Dash reads (claudeSessionRegistry.sessionEntryFrom, through readLiveSessions). */
const sessionEntrySchema = z.looseObject({
  pid: z.number().int().positive(),
  sessionId: opt(z.string()),
  jobId: opt(z.string()),
  name: opt(z.string()),
  messagingSocketPath: opt(z.string()),
  status: opt(z.string()),
  updatedAt: opt(z.number()),
  startedAt: opt(z.number()),
  version: opt(z.string()),
});

export function checkSessionEntry(raw: unknown): DriftFinding[] {
  return checkShape(sessionEntrySchema, raw);
}

/**
 * Transcript entry types with a `uuid` that Claude Code writes, as seen live
 * (2.1.332). The format is internal ("changes between versions",
 * code.claude.com/docs/en/sessions), so these come from transcripts, not docs.
 * `attachment` is context Claude Code attached to a turn (hook output,
 * reminders, edited-file snippets, tool listings); Dash totals none of it.
 */
export const TRANSCRIPT_ENTRY_TYPES = [
  'user',
  'assistant',
  'system',
  'summary',
  'file-history-snapshot',
  'queue-operation',
  'attachment',
] as const;

/** A transcript entry `type` Dash doesn't know: Claude Code wrote something new. */
export function checkTranscriptEntryType(type: unknown): DriftFinding[] {
  if ((TRANSCRIPT_ENTRY_TYPES as readonly unknown[]).includes(type)) return [];
  if (typeof type !== 'string') return [{ kind: 'wrong-type', path: 'type' }];
  const value = driftValue(type);
  return [{ kind: 'unknown-enum-value', path: 'type', ...(value ? { value } : {}) }];
}

/** A line of `history.jsonl`, the prompts the person sent (seen live, 2.1.358): a long paste is a placeholder in `display`, kept beside it or by its hash. */
const promptHistoryLineSchema = z.looseObject({
  display: z.string(),
  project: z.string(),
  sessionId: opt(z.string()),
  pastedContents: opt(
    z.record(z.string(), z.looseObject({ content: opt(z.string()), contentHash: opt(z.string()) })),
  ),
});
export type PromptHistoryLine = z.infer<typeof promptHistoryLineSchema>;

/** The line, or null with what is unlike it. */
export function checkPromptHistoryLine(raw: unknown): {
  line: PromptHistoryLine | null;
  findings: DriftFinding[];
} {
  const line = promptHistoryLineSchema.safeParse(raw).data ?? null;
  return { line, findings: line ? [] : checkShape(promptHistoryLineSchema, raw) };
}

/** An assistant line's `message.usage`, which token and cost totals add up. */
const usageSchema = z.looseObject({
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_creation_input_tokens: opt(z.number()),
  cache_read_input_tokens: opt(z.number()),
});

/**
 * The session an assistant line's request was made in, on the lines
 * `--fork-session` and `/branch` copy into a new session; a session's own lines
 * have none. In a fork of a fork each line still names the session that asked,
 * not the one it was copied from (seen live, 2.1.351 and 2.1.357).
 */
const requestSessionSchema = z.looseObject({ requestSessionId: opt(z.string()) });

/** The model families claudePricing prices; any other model id is priced as Sonnet 4. */
const PRICED_MODEL = /opus|sonnet|haiku|fable|mythos/i;

/**
 * Drift in one transcript message Dash totals: usage or a `requestSessionId`
 * of the wrong shape, or a model claudePricing has no family for (it falls
 * back to Sonnet's price).
 * `<synthetic>` is Claude Code's own placeholder for local messages.
 */
export function checkTranscriptUsage(
  usage: unknown,
  model: unknown,
  requestSessionId?: unknown,
): DriftFinding[] {
  const findings = checkShape(requestSessionSchema, { requestSessionId });
  if (usage !== undefined) findings.push(...under('message.usage', checkShape(usageSchema, usage)));
  if (typeof model === 'string' && model !== '<synthetic>' && !PRICED_MODEL.test(model)) {
    const value = driftValue(model);
    findings.push({
      kind: 'unknown-enum-value',
      path: 'message.model',
      ...(value ? { value } : {}),
    });
  }
  return findings;
}

/**
 * `plugins/installed_plugins.json`, the fields the slash-command list reads:
 * each plugin key's installs, with where it lives and for which project.
 */
const installedPluginsSchema = z.looseObject({
  plugins: z.record(
    z.string(),
    z.array(
      z.looseObject({
        scope: z.string(),
        installPath: z.string(),
        projectPath: opt(z.string()),
      }),
    ),
  ),
});

export function checkInstalledPlugins(raw: unknown): DriftFinding[] {
  return checkShape(installedPluginsSchema, raw);
}

/**
 * Claude Code's state file (`.claude.json`), the parts Dash reads:
 * each folder's entry in `projects` and its `hasTrustDialogAccepted`, for
 * workspace trust, and whose login the folder holds (`claudeAccount`). A
 * fresh install may have neither yet.
 */
const claudeStateSchema = z.looseObject({
  projects: opt(z.record(z.string(), z.unknown())),
  oauthAccount: z
    .looseObject({
      accountUuid: z.string().nullish(),
      organizationUuid: z.string().nullish(),
      userRateLimitTier: z.string().nullish(),
      organizationRateLimitTier: z.string().nullish(),
    })
    .nullish(),
});
const claudeStateProjectSchema = z.looseObject({ hasTrustDialogAccepted: opt(z.boolean()) });

/** Each folder's entry reports as `projects.*`: its key is the person's path, never sent. */
export function checkClaudeState(raw: unknown): DriftFinding[] {
  const findings = checkShape(claudeStateSchema, raw);
  if (findings.length) return findings;
  const projects = (raw as { projects?: Record<string, unknown> }).projects ?? {};
  const seen = new Map<string, DriftFinding>();
  for (const entry of Object.values(projects)) {
    for (const f of under('projects.*', checkShape(claudeStateProjectSchema, entry))) {
      seen.set(`${f.kind}\0${f.path}`, f);
    }
  }
  return [...seen.values()];
}
