/** `state` column of `claude agents --json`. */
export type SupervisorState = 'working' | 'blocked' | 'done' | 'failed' | 'stopped';
/** `status` column of `claude agents --json`, present while the process is alive. */
export type SupervisorStatus = 'busy' | 'waiting' | 'idle';

/** One row of `claude agents --json`. Unknown fields are dropped; fields the
 *  research-preview CLI may rename degrade to `undefined`, never throw. */
export interface SupervisorSession {
  /** Short job id (first 8 hex chars of `sessionId`); absent for interactive sessions. */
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
