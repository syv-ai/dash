/** The HookServer endpoints a hook may post to (`/hook/<endpoint>`). */
export type DashHookEndpoint =
  | 'stop'
  | 'busy'
  | 'session-start'
  | 'session-end'
  | 'inbox'
  | 'notification'
  | 'context'
  | 'tool-start'
  | 'tool-end'
  | 'tool-failure'
  | 'tool-batch'
  | 'interrupt'
  | 'stop-failure'
  | 'compact-start'
  | 'compact-end'
  | 'permission-request'
  | 'subagent-start'
  | 'subagent-stop'
  | 'elicitation'
  | 'elicitation-result';

const ANSWERS_PARAM = 'answers';
const INTERRUPTS_PARAM = 'interrupts';

/**
 * The query a PermissionRequest or Elicitation hook adds when its session also reports how
 * each prompt is answered (PostToolBatch): only then may Dash hold the wait
 * through another call's start.
 */
export const ANSWERS_REPORTED_QUERY = `${ANSWERS_PARAM}=1`;

/** Whether a hook's query carries ANSWERS_REPORTED_QUERY. */
export function answersReported(query: URLSearchParams): boolean {
  return query.get(ANSWERS_PARAM) === '1';
}

/**
 * The query a PermissionRequest hook adds when its session also has the
 * Interrupt hook: only then may Dash leave a deny to that hook.
 */
export const INTERRUPTS_REPORTED_QUERY = `${INTERRUPTS_PARAM}=1`;

/** Whether a hook's query carries INTERRUPTS_REPORTED_QUERY. */
export function interruptsReported(query: URLSearchParams): boolean {
  return query.get(INTERRUPTS_PARAM) === '1';
}
