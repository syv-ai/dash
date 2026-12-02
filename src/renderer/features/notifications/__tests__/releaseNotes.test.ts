import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  bundledNotes,
  compareVersions,
  normalizeVersion,
  parseReleaseNote,
  notesSince,
  releaseUrl,
} from '../releaseNotes';

describe('compareVersions', () => {
  it('orders by major, then minor, then patch', () => {
    expect(compareVersions('1.0.0', '0.9.9')).toBe(1);
    expect(compareVersions('0.13.0', '0.12.9')).toBe(1);
    expect(compareVersions('0.13.1', '0.13.0')).toBe(1);
    expect(compareVersions('0.13.0', '0.13.1')).toBe(-1);
    expect(compareVersions('0.13.0', '0.13.0')).toBe(0);
  });

  it('tolerates a leading v and the .DEV / pre-release suffix', () => {
    expect(compareVersions('v0.13.0', '0.13.0')).toBe(0);
    expect(compareVersions('0.13.0.DEV', '0.13.0')).toBe(0);
    expect(compareVersions('0.14.0-beta.1', '0.13.0')).toBe(1);
  });

  it('treats missing or malformed parts as 0', () => {
    expect(compareVersions('0.13', '0.13.0')).toBe(0);
    expect(compareVersions('garbage', '0.0.0')).toBe(0);
    expect(compareVersions('1', '0.99.99')).toBe(1);
  });
});

describe('normalizeVersion', () => {
  it('strips the v prefix and any suffix to a clean major.minor.patch', () => {
    expect(normalizeVersion('v0.13.0')).toBe('0.13.0');
    expect(normalizeVersion('0.13.0.DEV')).toBe('0.13.0');
    expect(normalizeVersion('0.14.0-beta.1')).toBe('0.14.0');
    expect(normalizeVersion('0.13')).toBe('0.13.0');
  });
});

describe('notesSince', () => {
  const notes = ['0.24.0', '0.26.0', '0.25.0', '0.27.0'].map((version) => ({
    version,
    headline: `notes ${version}`,
    summary: 'A summary.',
    steps: [],
  }));
  const versions = (current: string, since?: string) =>
    notesSince(current, since, notes).map((n) => n.version);

  it('takes every version after the last seen up to the running one, newest first', () => {
    expect(versions('0.26.0', '0.23.0')).toEqual(['0.26.0', '0.25.0', '0.24.0']);
    expect(versions('0.26.0', '0.25.0')).toEqual(['0.26.0']);
  });

  it('skips versions with no notes and holds nothing when none are bundled', () => {
    expect(versions('0.26.1', '0.25.5')).toEqual(['0.26.0']);
    expect(versions('0.28.1', '0.28.0')).toEqual([]);
  });

  it("takes only the running version's without a last seen (Settings' reopen)", () => {
    expect(versions('0.25.0')).toEqual(['0.25.0']);
    expect(versions('0.25.0.DEV')).toEqual(['0.25.0']);
    expect(versions('0.28.0')).toEqual([]);
  });
});

describe('releaseUrl', () => {
  it('builds the GitHub release tag URL with a normalized version', () => {
    expect(releaseUrl('0.13.0')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
    expect(releaseUrl('v0.13.0')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
    expect(releaseUrl('0.13.0.DEV')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
  });
});

describe('parseReleaseNote', () => {
  const file = (front: string, body: string) => `---\n${front}\n---\n\n${body}`;
  const STEPS =
    '## What you do now\n\n- **Git:** Update git.\n- **Old tabs:** Open them again with `+`.\n';
  const SUMMARY = 'Most of it is under the hood.\nThe keyboard reaches everything.\n\n';

  it('takes the headline, scene, summary and steps, and leaves "What changed" out', () => {
    const note = parseReleaseNote(
      '0.26.0',
      file(
        'headline: Reach everything\nscene: keyboard',
        `${SUMMARY}${STEPS}\n## What changed\n\n- A fix.\n`,
      ),
    );
    expect(note).toEqual({
      version: '0.26.0',
      headline: 'Reach everything',
      scene: 'keyboard',
      summary: 'Most of it is under the hood. The keyboard reaches everything.',
      steps: [
        { area: 'Git', text: 'Update git.' },
        { area: 'Old tabs', text: 'Open them again with `+`.' },
      ],
    });
  });

  it('reads a CRLF checkout with a byte-order mark, and a note without a scene or steps', () => {
    const raw = `\uFEFF${file('headline: Small fixes', 'Fixes.\n').replace(/\n/g, '\r\n')}`;
    expect(parseReleaseNote('0.26.1', raw)).toEqual({
      version: '0.26.1',
      headline: 'Small fixes',
      summary: 'Fixes.',
      steps: [],
    });
  });

  it.each([
    ['no front matter', `${SUMMARY}${STEPS}`, /no front matter/],
    ['no headline', file('scene: keyboard', SUMMARY), /no headline/],
    ['an empty headline', file('headline:', SUMMARY), /no headline/],
    ['an unknown field', file('headline: A\ntitle: B', SUMMARY), /"title: B"/],
    ['an unknown scene', file('headline: A\nscene: confetti', SUMMARY), /unknown scene/],
    ['no summary', file('headline: A', STEPS), /one summary paragraph/],
    ['a two-paragraph summary', file('headline: A', `One.\n\nTwo.\n\n${STEPS}`), /one summary/],
    ['a step without its area', file('headline: A', `${SUMMARY}${STEPS}- Update.\n`), /\*\*Area:/],
    [
      'prose among the steps',
      file('headline: A', `${SUMMARY}## What you do now\n\nDo these:\n\n- **Git:** Update.\n`),
      /only a bullet list/,
    ],
    ['two headlines', file('headline: A\nheadline: B', SUMMARY), /more than one headline:/],
    [
      'a list inside a step',
      file('headline: A', `${SUMMARY}## What you do now\n\n- **Git:** Update.\n  - Then this.\n`),
      /a list inside a step/,
    ],
    [
      'numbered steps',
      file('headline: A', `${SUMMARY}## What you do now\n\n1. **Git:** Update.\n`),
      /only a bullet list/,
    ],
    [
      'the steps under a ### heading',
      file('headline: A', `${SUMMARY}### What you do now\n\n- **Git:** Update.\n`),
      /as a ## heading/,
    ],
  ])('refuses a file with %s, naming it', (_, raw, why) => {
    expect(() => parseReleaseNote('9.9.9', raw)).toThrow(/release-notes\/9\.9\.9\.md/);
    expect(() => parseReleaseNote('9.9.9', raw)).toThrow(why);
  });
});

// The notes format's length rules (release-notes/unreleased.md): what the
// What's-new dialog shows stays short enough to read at a glance.
const HEADLINE_MAX = 60;
const SUMMARY_MAX = 280;
const SUMMARY_SENTENCES = 3;
const STEP_MAX = 90;
/** A change line, in unreleased.md and in What changed from 0.26.0 on. */
const CHANGE_MAX = 120;
const NOTHING_TO_DO = / Nothing to do\.$/;

/** Sentences in Markdown prose; a dot in inline code (`v0.16`) or in an
 *  e.g./i.e. ends none. */
const sentences = (markdown: string) =>
  markdown
    .replace(/`[^`]*`/g, 'code')
    .replace(/\b(e\.g|i\.e)\./gi, 'eg')
    .split(/[.!?](?:\s+|$)/)
    .filter((s) => s.trim()).length;
/** The length a reader sees: inline code's backticks don't show. */
const shown = (markdown: string) => markdown.replace(/`/g, '').length;

describe('the length rules', () => {
  it('count sentences past inline code and e.g./i.e.', () => {
    expect(sentences('Run `a.b` on v0.16, e.g. with `x`, i.e. once.')).toBe(1);
    expect(sentences('One. Two? Three!')).toBe(3);
  });

  it('measure the text without its code marks', () => {
    expect(shown('Run `gh auth login`.')).toBe('Run gh auth login.'.length);
  });
});

describe('the bundled notes', () => {
  it('each parse, so none is left out of the app', () => {
    const dir = join(process.cwd(), 'release-notes');
    const files = readdirSync(dir).filter((f) => /^\d.*\.md$/.test(f));
    for (const f of files)
      parseReleaseNote(f.slice(0, -'.md'.length), readFileSync(join(dir, f), 'utf8'));
    expect(bundledNotes).toHaveLength(files.length);
  });

  it('are only the version-named files, never unreleased.md', () => {
    expect(bundledNotes.map((n) => n.version).filter((v) => !/^\d+\.\d+\.\d+$/.test(v))).toEqual(
      [],
    );
  });

  it('hold no TODO, "What changed" included', () => {
    const dir = join(process.cwd(), 'release-notes');
    const todo = readdirSync(dir).filter(
      (f) => /^\d/.test(f) && readFileSync(join(dir, f), 'utf8').includes('TODO'),
    );
    expect(todo).toEqual([]);
  });

  it('keep the headline to a line, the summary to three sentences and each step to one', () => {
    const tooLong = bundledNotes.flatMap(({ version, headline, summary, steps }) => [
      ...(shown(headline) > HEADLINE_MAX ? [`${version} headline: ${shown(headline)} chars`] : []),
      ...(shown(summary) > SUMMARY_MAX || sentences(summary) > SUMMARY_SENTENCES
        ? [`${version} summary: ${shown(summary)} chars, ${sentences(summary)} sentences`]
        : []),
      ...steps
        .filter(({ text }) => shown(text) > STEP_MAX || sentences(text) > 1)
        .map(({ area, text }) => `${version} ${area}: ${shown(text)} chars, ${sentences(text)}`),
    ]);
    expect(tooLong).toEqual([]);
  });

  it('keep each change line to one short sentence, in unreleased.md and What changed', () => {
    const dir = join(process.cwd(), 'release-notes');
    const changeLines = (file: string, text: string) => {
      const changed = file === 'unreleased.md' ? text : (text.split('## What changed')[1] ?? '');
      // Steps in full are instructions to follow, not change lines.
      const lines = changed.replace(/^### Steps in full$[\s\S]*?(?=^### |(?![\s\S]))/m, '');
      return lines
        .split('\n')
        .filter((l) => l.startsWith('- **'))
        .map((l) => l.replace(/^- \*\*[^*]+:\*\* /, '').replace(NOTHING_TO_DO, ''));
    };
    const checked = readdirSync(dir).filter(
      (f) =>
        f === 'unreleased.md' ||
        (/^\d+\.\d+\.\d+\.md$/.test(f) && compareVersions(f.slice(0, -3), '0.26.0') >= 0),
    );
    const tooLong = checked.flatMap((f) =>
      changeLines(f, readFileSync(join(dir, f), 'utf8'))
        .filter((l) => shown(l) > CHANGE_MAX || sentences(l) > 1)
        .map((l) => `${f}: ${shown(l)} chars, ${sentences(l)} sentences: ${l.slice(0, 60)}`),
    );
    expect(tooLong).toEqual([]);
  });
});
