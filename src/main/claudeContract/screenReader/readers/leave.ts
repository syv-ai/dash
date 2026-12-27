import type { AskedLeave, Panel, PanelItem } from '@shared/conversation/panel';
import { aroundOptions, wordsOf } from '@shared/conversation/panelItems';

const HEAD = /^Permission Required: /;
/** Claude Code's question where it says no more than that it asks. */
const PLAIN_QUESTION = /^(?:Do you want|Would you like) to proceed\?$/;
const FILE_QUESTION = /^Do you want to (make this edit to|create|overwrite) (.+)\?$/;
const FILE_VERBS: Readonly<Record<string, 'edit' | 'create' | 'overwrite'>> = {
  'make this edit to': 'edit',
  create: 'create',
  overwrite: 'overwrite',
};
const SHELL = /^(?:Bash|PowerShell) command$/;
/** Said of a command Claude gave no reason for. */
const NO_REASON = 'Run shell command';
const READ = 'Read file';
const READ_CALL = /^Read\((.+)\)$/;
const FETCH = 'Fetch';
const PLAN = 'Ready to code?';
const PLAN_HEAD = "Here is Claude's plan:";
const PLAN_HEADING = /^heading level ([1-6]): /;

/** A prompt for a permission, read for what it is about; null for any other panel. One of a kind not known here keeps all its words. */
export function leaveIn(panel: Pick<Panel, 'title' | 'items'>): AskedLeave | null {
  if (!HEAD.test(panel.title)) return null;
  const what = panel.title.replace(HEAD, '');
  const { before } = aroundOptions(panel);
  const last = before.at(-1);
  const asked = last?.kind === 'text' && last.text.endsWith('?') ? last.text : null;
  const items = asked ? before.slice(0, -1) : before;
  const texts = items.flatMap((item) => wordsOf(item) ?? []);
  const leave = (to: AskedLeave['to'], found: Partial<AskedLeave>): AskedLeave => ({
    kind: 'leave',
    to,
    question: null,
    file: null,
    about: null,
    command: null,
    plan: null,
    items: [],
    ...found,
  });

  const [, does = '', file] = FILE_QUESTION.exec(asked ?? '') ?? [];
  const change = FILE_VERBS[does];
  if (change && file) {
    const [path] = texts;
    const isNamed = path === undefined || path === file;
    const rest = items.filter((item) => !(item.kind === 'text' && item.text === path));
    return leave(change, { file, about: isNamed ? null : path, items: rest });
  }
  if (SHELL.test(what) && texts.length > 1) {
    const [reason, ...command] = texts;
    return leave('run', { about: reason === NO_REASON ? null : reason, command });
  }
  const read = what === READ && READ_CALL.exec(texts[0] ?? '')?.[1];
  if (read) return leave('read', { about: read, items: items.slice(1) });
  if (what === FETCH) {
    const facts = texts.slice(1).map((text): PanelItem => ({ kind: 'text', text }));
    return leave('fetch', { about: texts[0] ?? null, items: facts });
  }
  if (what === PLAN) {
    const plan = texts
      .filter((text) => text !== PLAN_HEAD)
      .map((text) => text.replace(PLAN_HEADING, (_, level: string) => `${'#'.repeat(+level)} `));
    return leave('plan', { question: what, plan: plan.join('\n') });
  }
  const isPlain = !asked || PLAIN_QUESTION.test(asked);
  return isPlain
    ? leave('other', { question: what, items: before })
    : leave('other', { question: asked, about: what, items });
}
