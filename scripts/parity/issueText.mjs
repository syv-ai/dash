// GitHub refuses an issue body over 65,536 characters.
const DIFF_LIMIT = 18_000;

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

/** What differs from the committed recording, worst first; null when nothing does. */
export function issueText({ notRecorded, failedTests, unread, lists, screens, frames }) {
  const sections = [
    ...listSection('Scenarios that no longer run', notRecorded),
    ...listSection("The parser's tests that fail", failedTests),
    ...listSection('Panels the parser no longer reads', unread),
    ...diffSection('Commands and settings', lists),
    ...diffSection('Screens', screens),
    ...diffSection('What the parser makes of them', frames),
  ];
  return sections.length ? `${sections.join('\n\n')}\n` : null;
}
