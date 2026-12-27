import type { SessionVersion } from '@shared/conversation/dock';
import { DASH_REPO_URL } from '@shared/urls';

/** GitHub refuses an address much longer than 8000 characters, all of it encoded. */
const ADDRESS_LIMIT = 7000;
const CUT = '\n(cut)';
const TITLE = 'A Claude Code screen Dash does not recognise';

/** What goes to the issue, as the person reads and edits it first: the panel's lines and nothing around them. */
export const screenReport = (
  lines: readonly string[],
  claude: SessionVersion | undefined,
  dash: string,
): string =>
  [
    `Claude Code ${claude?.version ?? 'unknown'} (checked: ${claude?.checked ?? 'unknown'}), Dash ${dash || 'unknown'}`,
    '',
    ...lines.map((line) => `    ${line}`),
  ].join('\n');

/** The address of a new issue on Dash with `text` in it, not submitted; its end is cut where that is too long. */
export function issueUrl(text: string): string {
  const url = (body: string) =>
    `${DASH_REPO_URL}/issues/new?${new URLSearchParams({ title: TITLE, body }).toString()}`;
  const whole = url(text);
  if (whole.length <= ADDRESS_LIMIT) return whole;
  const fits = (length: number) => url(text.slice(0, length) + CUT).length <= ADDRESS_LIMIT;
  let [from, to] = [0, text.length];
  while (from < to) {
    const middle = Math.ceil((from + to) / 2);
    if (fits(middle)) from = middle;
    else to = middle - 1;
  }
  return url(text.slice(0, from) + CUT);
}
