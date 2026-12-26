import { create } from 'zustand';
import { basename } from '@shared/paths';
import { visibleText } from '@shared/visibleText';
import { bus, confirmWith, track, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { hasScripts } from './scriptsIn';

/*
 * Whether an HTML file's scripts may run: allowed for one version of one file
 * until Dash quits, or for every HTML file by a setting; and off again where
 * main had to stop them. The page itself is main's (`editor:servePage`).
 */

/** One version of a file: the working file, edits to come included, or the file as a commit has it.
 *  A yes to your own says nothing of the one in somebody's PR. */
export interface FileVersion {
  /** Its absolute path. */
  file: string;
  /** The commit it is from; null for the working file. */
  revision: string | null;
}

const keyOf = ({ file, revision }: FileVersion) => JSON.stringify([revision, file]);

/** File versions, each by its key. */
interface Scripts {
  allowed: ReadonlySet<string>;
  /** Those the person was asked about: the dialog opens by itself once for each. */
  asked: ReadonlySet<string>;
  /** Those that stopped Dash answering (`editor:pagesStopped`), until the person runs them again. */
  stopped: ReadonlySet<string>;
}

const NONE: Scripts = { allowed: new Set(), asked: new Set(), stopped: new Set() };
const useScripts = create<Scripts>(() => NONE);

const plus = (set: ReadonlySet<string>, ...keys: string[]) => new Set([...set, ...keys]);
const minus = (set: ReadonlySet<string>, ...keys: string[]) =>
  new Set([...set].filter((key) => !keys.includes(key)));

type State = 'on' | 'off' | 'stopped';

/** The one rule on whether a file version's scripts may run. */
const stateOf = (always: boolean, { allowed, stopped }: Scripts, key: string): State =>
  stopped.has(key) ? 'stopped' : always || allowed.has(key) ? 'on' : 'off';

/** `version`'s scripts, its name to main, and whether running them asks the person first. */
export function useScriptState(version: FileVersion): { state: State; key: string; asks: boolean } {
  const always = useSettings((s) => s.runHtmlScripts);
  const key = keyOf(version);
  return { state: useScripts((s) => stateOf(always, s, key)), key, asks: !always };
}

/** The person wants `version`'s scripts to run: asks whether they may, unless every file's do. */
export async function askToRunScripts(version: FileVersion): Promise<void> {
  const key = keyOf(version);
  const run = (change: Partial<Scripts> = {}) =>
    useScripts.setState((s) => ({ stopped: minus(s.stopped, key), ...change }));
  // They are off only because they were stopped, so there is nothing to allow.
  if (useSettings.getState().runHtmlScripts) return run();

  useScripts.setState((s) => ({ asked: plus(s.asked, key) }));
  const span =
    version.revision === null
      ? 'They run until you quit Dash, also when the file changes.'
      : `They run until you quit Dash, in the file as it is in ${version.revision.slice(0, 7)}.`;
  const { confirmed, checked: always } = await confirmWith({
    title: `Run the scripts in ${visibleText(basename(version.file), 80)}?`,
    message: `${span} The page can’t reach Dash or your files, it can’t connect to the network, and its links don’t open.`,
    checkbox: 'Always run scripts in HTML files',
    confirmLabel: 'Run scripts',
    cancelLabel: 'Not now',
    // The page is code: a reflexive Enter must not run it.
    focusCancel: true,
  });
  track('html_scripts_answered', { answer: !confirmed ? 'not_now' : always ? 'always' : 'file' });
  if (!confirmed) return;
  if (always) useSettings.getState().setRunHtmlScripts(true);
  run(always ? {} : { allowed: plus(useScripts.getState().allowed, key) });
}

/** The person chose to see `version` rendered: asks, once for each, where its scripts would be off. */
export function offerScripts(version: FileVersion, html: string): void {
  const scripts = useScripts.getState();
  const key = keyOf(version);
  if (scripts.asked.has(key)) return;
  if (stateOf(useSettings.getState().runHtmlScripts, scripts, key) !== 'off') return;
  if (hasScripts(html)) void askToRunScripts(version);
}

/** Turn off the scripts main stopped, and take back the yes they had: a boot module's (`module.ts`). */
export function followStoppedPages(): Unsubscribe {
  return bus.on('editor:pagesStopped', ({ versions }) =>
    useScripts.setState((s) => ({
      allowed: minus(s.allowed, ...versions),
      stopped: plus(s.stopped, ...versions),
    })),
  );
}

/** @internal Test seam: the store outlives a test. */
export const forgetScripts = () => useScripts.setState(NONE);
