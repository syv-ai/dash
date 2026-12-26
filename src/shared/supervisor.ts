/** `state` column of `claude agents --json`. */
export type SupervisorState = 'working' | 'blocked' | 'done' | 'failed' | 'stopped';
/** `status` column of `claude agents --json`, present while the process is alive. */
export type SupervisorStatus = 'busy' | 'waiting' | 'idle';

/** One row of `claude agents --json`. Unknown fields are dropped; fields the
 *  research-preview CLI may rename degrade to `undefined`, never throw. */
export interface SupervisorSession {
  /** The config folder whose supervisor lists it; null for Dash's own environment's. */
  home: string | null;
  /** Short job id (first 8 hex chars of `sessionId`), its home's own; absent for interactive sessions. */
  id?: string;
  sessionId?: string;
  name?: string;
  cwd: string;
  kind: 'interactive' | 'background';
  startedAt: number;
  state?: SupervisorState;
  status?: SupervisorStatus;
  waitingFor?: string;
  pid?: number;
  /** Model-written one-line summary of what the session is doing. */
  detail?: string;
}

/** A job as the renderer names it to main. */
export interface JobRef {
  home: string | null;
  jobId: string;
}

/** A job's name across homes, two of which can hold the same id. */
export const jobKey = ({ home, jobId }: JobRef): string =>
  home === null ? jobId : `${jobId}:${home}`;

/** A listing's jobs by `jobKey`. */
export function sessionsByJob(
  rows: readonly SupervisorSession[],
): Map<string, SupervisorSession & { id: string }> {
  return new Map(
    rows.flatMap((row) =>
      row.id ? [[jobKey({ home: row.home, jobId: row.id }), { ...row, id: row.id }] as const] : [],
    ),
  );
}
