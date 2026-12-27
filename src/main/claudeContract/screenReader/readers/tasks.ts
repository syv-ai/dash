import type { BackgroundTask } from '@shared/conversation/backgroundTasks';
import type { Panel } from '@shared/conversation/panel';

const TITLE = 'Background';
/** The line under the title, where there is one: "2 shells", "3 background tasks" over a heading for each kind. */
const COUNTED = /^(?:\d+ (.+)|No tasks currently running)$/;
const ROW = /^(\p{Ll}[\p{Ll} ]*): (.*)$/u;
/** Rows that would unfold others in the terminal, and do nothing in screen-reader mode, whichever key they get. */
const FOLDED = /^(?:Earlier in this session|System tasks, \d+ hidden)$/;

/** Of a task that is over, which stays in the list for a while. */
const ENDED: ReadonlySet<string> = new Set(['completed', 'done', 'failed', 'killed', 'stopped']);

/** "2 shells" and "Shells" as "Shell"; "Background agents" by the name Dash has for them. */
function typeIn(counted: string): string {
  const one = counted.replace(/s$/, '');
  return /\bagent$/i.test(one) ? 'Subagent' : one.charAt(0).toUpperCase() + one.slice(1);
}

/** What `/tasks` lists as running; null for any other panel, and for a list with a row not known here. */
export function tasksIn({ title, items }: Pick<Panel, 'title' | 'items'>): BackgroundTask[] | null {
  const [first] = items;
  const count = first?.kind === 'text' ? COUNTED.exec(first.text) : [];
  if (title !== TITLE || !count) return null;
  let type = typeIn(count[1] ?? '');
  const tasks: BackgroundTask[] = [];
  for (const item of count.length ? items.slice(1) : items) {
    if (item.kind === 'text') type = typeIn(item.text);
    if (item.kind !== 'option' || FOLDED.test(item.label)) continue;
    const [, state, said] = ROW.exec(item.label) ?? [];
    if (state === undefined || said === undefined) return null;
    if (ENDED.has(state)) continue;
    // Its state stands at the end once more; a name that takes more than the line has lost that.
    const at = said.lastIndexOf(`, ${state}`);
    const after = said.slice(at + state.length + 2);
    const isWhole = at >= 0 && (after === '' || after.startsWith(' · '));
    tasks.push({
      key: item.key,
      label: item.label,
      type,
      name: isWhole ? said.slice(0, at) : said,
      isWhole,
      state,
      about: (isWhole && after.slice(3)) || null,
    });
  }
  return tasks;
}
