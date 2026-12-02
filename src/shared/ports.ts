/** Where a host port came from. Surfaced in the ports panel tooltip. */
export type PortSource = 'fixed' | 'hash' | 'override' | 'probe';

export interface TaskPort {
  id: string;
  taskId: string;
  label: string;
  /** null for Tier 1 (fixed) entries — they have no env var. */
  envVar: string | null;
  /** null for Tier 1 entries; the schema-declared port the assignment was derived from. */
  defaultPort: number | null;
  hostPort: number;
  source: PortSource;
  /** Optional repo-specific service commands from .dash/ports.json. */
  runCommand: string | null;
  stopCommand: string | null;
  logsCommand: string | null;
  cwd: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What `service:run` asks of the service runner: one service, by its label, or every service of the task. */
export type PortsServiceRequest =
  | { taskId: string; op: 'start' | 'stop' | 'logs'; label: string }
  | { taskId: string; op: 'startAll' | 'stopAll' };

/** Per-task liveness map keyed by host port. 'unknown' = first probe pending. */
export type PortLiveness = 'up' | 'down' | 'unknown';

export interface PortLivenessUpdate {
  taskId: string;
  results: Record<number, PortLiveness>;
}
