export type ParsedVersion = readonly [major: number, minor: number, patch: number];

/** The leading `M.m.p` of a `claude --version` string ("2.1.278 (Claude Code)"), else null. */
export function parseClaudeVersion(version: string | null | undefined): ParsedVersion | null {
  if (!version) return null;
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Semver-style ordering on the parsed triple: -1, 0 or 1. */
export function compareClaudeVersions(a: ParsedVersion, b: ParsedVersion): -1 | 0 | 1 {
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]! ? -1 : 1;
  }
  return 0;
}

/** Whether `version` came after `checked`; not for one that isn't known. */
export function isNewerVersion(version: string, checked: string): boolean {
  const [a, b] = [parseClaudeVersion(version), parseClaudeVersion(checked)];
  return !!a && !!b && compareClaudeVersions(a, b) > 0;
}

/**
 * The Claude Code version a drift report carries. Hook payloads name no
 * version, so a task's comes from what its own session last said (the
 * statusLine's `version`, or the version ClaudeUpdateService read from its
 * process); otherwise the installed `claude --version`; otherwise `unknown`.
 */
const taskVersions = new Map<string, string>();
let installed: string | null = null;

const normalise = (raw: string | null | undefined) => parseClaudeVersion(raw)?.join('.') ?? null;

export function setInstalledClaudeVersion(raw: string | null): void {
  installed = normalise(raw);
}

export function noteTaskClaudeVersion(taskId: string, raw: string | null | undefined): void {
  const v = normalise(raw);
  if (v) taskVersions.set(taskId, v);
}

export function claudeVersionFor(taskId?: string): string {
  return (taskId && taskVersions.get(taskId)) || installed || 'unknown';
}
