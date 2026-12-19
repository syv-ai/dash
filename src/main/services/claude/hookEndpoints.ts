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
  | 'stop-failure'
  | 'compact-start'
  | 'compact-end'
  | 'permission-request'
  | 'subagent-start'
  | 'subagent-stop'
  | 'elicitation'
  | 'elicitation-result';
