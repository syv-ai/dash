// GitHub refuses an issue body over 65,536 characters, which the diffs share.
const DIFF_LIMIT = 9_000;

const fenced = (language, text) => `~~~~~${language}\n${text.trimEnd()}\n~~~~~`;

function diffSection(title, diff) {
  if (!diff) return [];
  const cut = diff.length > DIFF_LIMIT;
  return [
    `### ${title}`,
    fenced('diff', cut ? diff.slice(0, DIFF_LIMIT) : diff),
    ...(cut ? ["Cut here; the whole diff is in the run's `screens.diff`."] : []),
  ];
}

const listSection = (title, lines) =>
  lines.length ? [`### ${title}`, fenced('', lines.join('\n'))] : [];

/** What the recorder's `log` says went wrong, and the scenarios of `names` it never got to. */
export function notRecorded(log, names) {
  const failed = (log.match(/^failed .+$/gm) ?? []).filter((line) =>
    names.some((name) => line.startsWith(`failed ${name}:`)),
  );
  const missing = names.filter(
    (name) => !new RegExp(`^(recorded|failed) ${name}(:|$)`, 'm').test(log),
  );
  return [...failed, ...missing.map((name) => `${name}: the recorder stopped before it was done`)];
}

/** What differs from the committed recording, worst first; null when nothing does. */
export function issueText({
  notRecorded,
  failedTests,
  unread,
  lists,
  screens,
  frames,
  transcripts,
  entries,
  posts,
}) {
  const sections = [
    ...listSection('Scenarios that no longer run', notRecorded),
    ...listSection("The parser's tests that fail", failedTests),
    ...listSection('Panels the parser no longer reads', unread),
    ...diffSection('Commands and settings', lists),
    ...diffSection('Screens', screens),
    ...diffSection('What the parser makes of them', frames),
    ...diffSection('Transcripts', transcripts),
    ...diffSection('What Dash reads in them', entries),
    ...diffSection("What Dash's mod posts", posts),
  ];
  return sections.length ? `${sections.join('\n\n')}\n` : null;
}
