import type { ActivityError, ActivityInfo, ActivityState } from '@shared/activity';
import type { AgentState } from '@renderer/ui/components';

/**
 * A task's agent state, the one mapping its dot reads (the sidebar's rows, the
 * project page's dots and counts). `waiting` needs you, `error` failed, `busy`
 * works; an idle session is done until the user has seen it, then idle. A
 * sleeping (`stopped`) session and one that never ran are asleep: no live
 * session.
 */
export function agentState(info: ActivityInfo | undefined, unseen: boolean): AgentState {
  switch (info?.state) {
    case 'waiting':
      return 'needs';
    case 'error':
      return 'fail';
    case 'busy':
      return 'work';
    case 'idle':
      return unseen ? 'done' : 'idle';
    default:
      return 'asleep';
  }
}

/** A session that can be put to sleep: present and not already asleep. */
export function hasLiveSession(state: ActivityState | undefined): boolean {
  return !!state && state !== 'stopped';
}

/** Every state, most urgent first: the order lists and counts show them in. */
export const STATE_ORDER: readonly AgentState[] = [
  'needs',
  'fail',
  'work',
  'done',
  'idle',
  'asleep',
];

/** What each state is called wherever words are needed (labels, group headings, counts). */
export const STATE_LABELS: Record<AgentState, string> = {
  needs: 'Needs you',
  fail: 'Failed',
  work: 'Working',
  done: 'Done',
  idle: 'Idle',
  asleep: 'Sleeping',
};

/** The states a project's roll-up shows: a live session's, `done` aside, as the roll-up ignores what was seen. */
export type RollupState = Extract<AgentState, 'fail' | 'needs' | 'work' | 'idle'>;

/** The roll-up's states, most urgent first. */
export const ROLLUP_ORDER: readonly RollupState[] = ['fail', 'needs', 'work', 'idle'];

/** A state's word, with any detail after it ("Needs you: Approve Bash"); a
 *  detail that already says the word ("Authentication failed") stands alone. */
export function stateLabel(state: AgentState, detail?: string): string {
  const word = STATE_LABELS[state];
  if (!detail) return word;
  return detail.toLowerCase().includes(word.toLowerCase()) ? detail : `${word}: ${detail}`;
}

const ERROR_LABELS: Record<ActivityError['type'], string> = {
  rate_limit: 'Rate limited',
  authentication_failed: 'Authentication failed',
  oauth_org_not_allowed: 'Organization not allowed',
  account_on_hold: 'Account on hold',
  billing_error: 'Billing error',
  invalid_request: 'Invalid request',
  model_not_found: 'Model not found',
  server_error: 'API server error',
  max_output_tokens: 'Output token limit reached',
  cloud_credential_error: 'Cloud credentials failed',
  supervisor: 'Session failed',
  unknown: 'Failed',
};

/** A failed task's reason: the error's own message, else a label for its type. */
export function failureReason(error: ActivityError | undefined): string {
  return error?.message?.trim() || ERROR_LABELS[error?.type ?? 'unknown'];
}

/** What a task's state dot says on hover: the tool at work, the wait, the failure. */
export function stateTooltip(state: AgentState, info: ActivityInfo | undefined): string {
  if (state === 'work') {
    return stateLabel(state, info?.compacting ? 'Compacting context…' : info?.tool?.label);
  }
  if (state === 'needs') return stateLabel(state, info?.detail?.trim());
  if (state === 'fail') return stateLabel(state, failureReason(info?.error));
  return STATE_LABELS[state];
}
