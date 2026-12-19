import * as fs from 'fs';
import * as path from 'path';
import { loadWorkspacePorts, loadPortOverrides } from './workspacePortsConfig';
import { allocatePorts } from './portAllocator';
import { composeWorktreeEnv, formatEnvExport } from './derivedEnv';
import { databaseService } from '@main/db';
import type { TaskPort } from '@shared/ports';

// The per-task port lifecycle: load schema and overrides, allocate against the
// taken ports, persist, write the export file. The PTY env and the export file
// (what pytest, compose or CI source outside Dash) both come from `buildEnv`,
// so they can't disagree.

const GITIGNORE_FILE = '.gitignore';

// Header marker introduces the Dash-managed section; entries are kept in sync
// per-line (see ensureGitignoreEntries) so adding a new managed file ignores it
// even on worktrees onboarded before that file existed.
const GITIGNORE_HEADER = '# Dash — port management (generated per-worktree; do not commit)';

// The name a hand-rolled dev.sh writes, so `source .env.worktree` keeps working.
const DEFAULT_EXPORT_FILE = '.env.worktree';

export interface SetupTaskPortsArgs {
  taskId: string;
  worktreePath: string;
  /** What the allocator hashes into per-worktree offsets. Defaults to the
   *  worktree's basename, so two developers on the same branch get the same
   *  ports; pass one when the basename isn't stable. */
  hashKey?: string;
}

/** Resolve and persist a task's ports. With `.dash/ports.json` missing or
 *  malformed it returns none rather than block worktree setup; a non-empty
 *  `errors` after the call means the file was there but invalid, which the
 *  watcher surfaces in the setup wizard. */
export function setupTaskPorts(args: SetupTaskPortsArgs, errors?: string[]): TaskPort[] {
  const ports = loadWorkspacePorts(args.worktreePath, errors);
  if (!ports) {
    // Clear a previous good config's rows and its export file, so nothing
    // outside Dash sources defunct ports.
    databaseService.setTaskPorts(args.taskId, []);
    removeExportFile(args.worktreePath, DEFAULT_EXPORT_FILE);
    return [];
  }

  const overrides = loadPortOverrides(args.worktreePath);
  const taken = databaseService.getTakenHostPorts(args.taskId);
  const hashKey = args.hashKey ?? path.basename(args.worktreePath);
  const assignments = allocatePorts({ ports, worktreeName: hashKey, overrides, taken });

  const persisted = databaseService.setTaskPorts(
    args.taskId,
    assignments.map((a) => ({
      label: a.label,
      envVar: a.envVar ?? null,
      defaultPort: a.defaultPort ?? null,
      hostPort: a.hostPort,
      source: a.source,
      runCommand: a.run ?? null,
      stopCommand: a.stop ?? null,
      logsCommand: a.logs ?? null,
      cwd: a.cwd ?? null,
    })),
  );

  const exportFile = ports.exportFile ?? DEFAULT_EXPORT_FILE;
  writeExportFile(args.worktreePath, exportFile, persisted, ports.derived);
  ensureGitignoreEntries(args.worktreePath, exportFile);
  return persisted;
}

/** A task's ports as persisted. */
export function getTaskPorts(taskId: string): TaskPort[] {
  return databaseService.getTaskPorts(taskId);
}

/** A task's full env: port vars plus the resolved `derived` composites. */
export function getTaskPortEnv(taskId: string): Record<string, string> {
  const task = databaseService.getTask(taskId);
  if (!task) return {};
  return buildEnv(task.path, databaseService.getTaskPorts(taskId));
}

/** Same as getTaskPortEnv but keyed by worktree path (a shell PTY's cwd). */
export function getWorktreePortEnv(worktreePath: string): Record<string, string> {
  const task = databaseService.getTaskByPath(worktreePath);
  if (!task) return {};
  return buildEnv(worktreePath, databaseService.getTaskPorts(task.id));
}

/** The worktree's env from its ports and ports.json's `derived` templates.
 *  Reloads the (tiny) file each call, so a `derived` edit applies without
 *  re-running allocation. */
function buildEnv(worktreePath: string, ports: TaskPort[]): Record<string, string> {
  const entries = portEntries(ports);
  // The common case (most tasks have no ports.json, and this runs on every
  // spawn); it also keeps unresolved `${VAR}` text out of the env.
  if (entries.length === 0) return {};
  const config = loadWorkspacePorts(worktreePath);
  return Object.fromEntries(composeWorktreeEnv(entries, config?.derived));
}

/** Ordered [envVar, hostPort] pairs for a task's Tier-2 ports. */
function portEntries(ports: TaskPort[]): Array<[string, number]> {
  const entries: Array<[string, number]> = [];
  for (const p of ports) {
    if (p.envVar) entries.push([p.envVar, p.hostPort]);
  }
  return entries;
}

/** Write the export file (`export VAR='…'` lines), or remove it when there's
 *  nothing to export. Best effort: a failure logs, never blocks setup. */
function writeExportFile(
  worktreePath: string,
  exportFile: string,
  ports: TaskPort[],
  derived: Record<string, string> | undefined,
): void {
  const entries = composeWorktreeEnv(portEntries(ports), derived);
  if (entries.length === 0) {
    removeExportFile(worktreePath, exportFile);
    return;
  }
  const target = path.join(worktreePath, exportFile);
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, formatEnvExport(entries), 'utf-8');
  } catch (err) {
    console.error(
      `[taskPorts] Failed to write ${target}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function removeExportFile(worktreePath: string, exportFile: string): void {
  try {
    fs.rmSync(path.join(worktreePath, exportFile), { force: true });
  } catch {
    /* best effort */
  }
}

/** Make the worktree's own .gitignore (not core.excludesFile, so the edit is
 *  visible) ignore Dash's generated files. Per line, so a worktree onboarded
 *  before a file existed picks it up on the next allocation. */
function ensureGitignoreEntries(worktreePath: string, exportFile: string): void {
  const required = ['.dash/ports.local.json', exportFile];
  const gitignorePath = path.join(worktreePath, GITIGNORE_FILE);

  let existing = '';
  try {
    if (fs.existsSync(gitignorePath)) existing = fs.readFileSync(gitignorePath, 'utf-8');
  } catch (err) {
    console.error(
      `[taskPorts] Failed to read ${gitignorePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  const present = new Set(existing.split('\n').map((l) => l.trim()));
  const missing = required.filter((entry) => !present.has(entry));
  if (missing.length === 0) return;

  const parts: string[] = [];
  let body = existing;
  if (body.length > 0 && !body.endsWith('\n')) body += '\n';
  if (!body.includes(GITIGNORE_HEADER)) {
    if (body.length > 0 && !body.endsWith('\n\n')) parts.push('');
    parts.push(GITIGNORE_HEADER);
  }
  parts.push(...missing, '');

  try {
    fs.writeFileSync(gitignorePath, body + parts.join('\n'), 'utf-8');
  } catch (err) {
    console.error(
      `[taskPorts] Failed to write ${gitignorePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
