// The release notes bundled into the renderer, and which of them the What's-new
// dialog shows.

import { marked, type Token, type Tokens } from 'marked';
import { caught } from '@shared/caught';
import { compareVersions, normalizeVersion } from '@shared/versions';
import { releaseUrl as tagUrl } from '@renderer/features/appUpdate';

/** The scenes a note's `scene:` may name; `WhatsNewScene` draws one for each. */
export const SCENES = ['keyboard', 'orchestrator'] as const;
export type SceneName = (typeof SCENES)[number];

/** One "What you do now" bullet, `- **Area:** text`. */
export interface ReleaseStep {
  area: string;
  /** Markdown, one line. */
  text: string;
}

/** A `release-notes/<version>.md` as the What's-new dialog shows it; "What
 *  changed" is the GitHub release's and stays out. */
export interface ReleaseNote {
  version: string;
  headline: string;
  scene?: SceneName;
  /** Markdown, one paragraph. */
  summary: string;
  steps: ReleaseStep[];
}

const STEPS_HEADING = 'What you do now';
const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const FIELD = /^(headline|scene):(.*)$/;
const STEP = /^\*\*([^*]+?):\*\*\s+(\S[\s\S]*)$/;

const isScene = (name: string): name is SceneName => (SCENES as readonly string[]).includes(name);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * A notes file, strictly: front matter of `headline:` and an optional
 * `scene:`, one summary paragraph before the first heading, and under
 * "What you do now" only a list of `- **Area:** text` bullets (or no
 * section). Throws on anything else, naming the file: the bundled notes are
 * parsed as the renderer loads, so `releaseNotes.test.ts` fails on a
 * malformed one before it ships.
 */
export function parseReleaseNote(version: string, raw: string): ReleaseNote {
  const fail = (why: string): never => {
    throw new Error(`release-notes/${version}.md ${why}`);
  };
  // A Windows checkout may carry CRLF, and an editor a byte-order mark.
  const source = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const front = FRONT_MATTER.exec(source) ?? fail('has no front matter (--- headline: … ---)');
  const fields = new Map<string, string>();
  for (const line of front[1]!.split('\n')) {
    const [, key, value] = FIELD.exec(line) ?? fail(`has "${line}" in its front matter`);
    if (fields.has(key!)) fail(`has more than one ${key}:`);
    fields.set(key!, value!.trim());
  }
  const headline = fields.get('headline') || fail('has no headline');
  const scene = fields.get('scene');
  if (scene !== undefined && !isScene(scene)) fail(`names an unknown scene "${scene}"`);

  const tokens = marked.lexer(source.slice(front[0].length), { gfm: true });
  const headingFrom = (from: number) => {
    const at = tokens.findIndex((t, i) => i >= from && t.type === 'heading');
    return at < 0 ? tokens.length : at;
  };
  const content = (from: number, to: number): Token[] =>
    tokens.slice(from, to).filter((t) => t.type !== 'space');

  const lead = content(0, headingFrom(0));
  if (lead.length !== 1 || lead[0]!.type !== 'paragraph') {
    fail('needs one summary paragraph before its first heading');
  }
  const summary = oneLine((lead[0] as Tokens.Paragraph).text);

  const stepsAt = tokens.findIndex(
    (t) => t.type === 'heading' && (t as Tokens.Heading).text === STEPS_HEADING,
  );
  if (stepsAt >= 0 && (tokens[stepsAt] as Tokens.Heading).depth !== 2) {
    fail(`needs "${STEPS_HEADING}" as a ## heading`);
  }
  const section = stepsAt < 0 ? [] : content(stepsAt + 1, headingFrom(stepsAt + 1));
  const list = section[0] as Tokens.List | undefined;
  if (section.length > 1 || (list && (list.type !== 'list' || list.ordered))) {
    fail(`needs only a bullet list under "${STEPS_HEADING}"`);
  }
  const steps = (list?.items ?? []).map((item) => {
    if (item.tokens.some((t) => t.type === 'list'))
      fail(`has a list inside a step: "${item.text}"`);
    const [, area, text] =
      STEP.exec(item.text.trim()) ?? fail(`has a step without its **Area:**: "${item.text}"`);
    return { area: area!, text: oneLine(text!) };
  });

  return { version, headline, ...(scene && { scene: scene as SceneName }), summary, steps };
}

/** `release-notes/<version>.md` at the repo root, bundled into the renderer;
 *  only version-named files, so `unreleased.md` stays out of the app. */
export const bundledNotes: ReleaseNote[] = Object.entries(
  import.meta.glob<string>('../../../../release-notes/[0-9]*.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).flatMap(([path, raw]) => {
  const version = path.slice(path.lastIndexOf('/') + 1, -'.md'.length);
  // One malformed note must not stop the app from booting: it is left out and
  // logged here, while releaseNotes.test.ts parses every file strictly.
  try {
    return [parseReleaseNote(version, raw)];
  } catch (err) {
    caught('releaseNotes.parse', err, 'a release is left out');
    return [];
  }
});

/** The notes of every version after `since` up to `current`, newest first;
 *  only `current`'s without `since`. Versions with no notes are skipped. */
export function notesSince(
  current: string,
  since: string | undefined,
  notes: readonly ReleaseNote[],
): ReleaseNote[] {
  const shown = ({ version }: ReleaseNote) =>
    since
      ? compareVersions(version, since) === 1 && compareVersions(version, current) <= 0
      : compareVersions(version, current) === 0;
  return notes.filter(shown).sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * The releases an update from `since` to `current` jumped over, in one line:
 * `0.33.0 → 0.36.0 · 3 releases`; undefined for a step of one. The count is
 * left out when the notes don't reach back to `since`.
 */
export function releaseJump(
  current: string,
  since: string,
  notes: readonly ReleaseNote[],
): string | undefined {
  const count = notesSince(current, since, notes).length;
  if (count < 2) return undefined;
  const jump = `${normalizeVersion(since)} → ${normalizeVersion(current)}`;
  const reachesBack = notes.some(({ version }) => compareVersions(version, since) <= 0);
  return reachesBack ? `${jump} · ${count} releases` : jump;
}

/** A note's GitHub release page, its version normalised (`0.13.0.DEV` → `…/tag/v0.13.0`). */
export function releaseUrl(version: string): string {
  return tagUrl(normalizeVersion(version));
}
