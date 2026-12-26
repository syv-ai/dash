import { create } from 'zustand';
import { basename } from '@shared/paths';
import { visibleText } from '@shared/visibleText';
import { confirmWith, track } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

/*
 * Whether an HTML file has scripts, and whether they may run: allowed for one
 * file until Dash quits, or for every HTML file by a setting. Files are named
 * by their absolute path. The page itself is main's (`editor:servePage`).
 */

/** What every page with scripts holds somewhere in its text: spares the rest a parse at each key. */
const MAYBE_SCRIPTS = /<script|\bon[a-z]+\s*=|javascript:/i;
/** The URL parser drops spaces ahead of a scheme, and tabs and newlines in it. */
const SCRIPT_LINK = /^\s*javascript:/i;

/** Whether the page `html` makes has scripts to run: a script element, a handler or a `javascript:` link. */
export function hasScripts(html: string): boolean {
  if (!MAYBE_SCRIPTS.test(html)) return false;
  // A parsed document runs nothing and loads nothing.
  const page = new DOMParser().parseFromString(html, 'text/html');
  return [...page.querySelectorAll('*')].some(
    (el) =>
      el.localName === 'script' ||
      [...el.attributes].some(({ name, value }) => /^on/i.test(name) || SCRIPT_LINK.test(value)),
  );
}

interface FileScripts {
  allowed: ReadonlySet<string>;
  /** Files the person was asked about: the dialog opens by itself once for each. */
  asked: ReadonlySet<string>;
}

const useFileScripts = create<FileScripts>(() => ({ allowed: new Set(), asked: new Set() }));

/** The one rule on whether `file`'s scripts may run. */
const mayRun = (always: boolean, { allowed }: FileScripts, file: string): boolean =>
  always || allowed.has(file);

export function useMayRunScripts(file: string): boolean {
  const always = useSettings((s) => s.runHtmlScripts);
  return useFileScripts((s) => mayRun(always, s, file));
}

/** Ask the person whether `file`'s scripts may run. */
export async function askToRunScripts(file: string): Promise<void> {
  useFileScripts.setState((s) => ({ asked: new Set(s.asked).add(file) }));
  const { confirmed, checked: always } = await confirmWith({
    title: `Run the scripts in ${visibleText(basename(file), 80)}?`,
    message:
      'They run until you quit Dash, also when the file changes. The page can’t reach Dash, your files or the network, and its links don’t open.',
    checkbox: 'Always run scripts in HTML files',
    confirmLabel: 'Run scripts',
    cancelLabel: 'Not now',
    // The page is code: a reflexive Enter must not run it.
    focusCancel: true,
  });
  track('html_scripts_answered', { answer: !confirmed ? 'not_now' : always ? 'always' : 'file' });
  if (!confirmed) return;
  if (always) useSettings.getState().setRunHtmlScripts(true);
  else useFileScripts.setState((s) => ({ allowed: new Set(s.allowed).add(file) }));
}

/** The person chose to see `file` rendered: asks, once per file, where its scripts would be off. */
export function offerScripts(file: string, html: string): void {
  const files = useFileScripts.getState();
  if (files.asked.has(file) || mayRun(useSettings.getState().runHtmlScripts, files, file)) return;
  if (hasScripts(html)) void askToRunScripts(file);
}

/** @internal Test seam: the store outlives a test. */
export const forgetScripts = () =>
  useFileScripts.setState({ allowed: new Set(), asked: new Set() });
