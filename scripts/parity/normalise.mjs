// What differs between two runs on one Claude Code version (paths, the clock,
// ports, the spinner's word) written the same, so a diff shows only what Claude
// Code changed.

const RULES = [
  // The terminal's answer to a focus request, which a run may print or not.
  [/\^\[\[I/g, ''],
  [/Claude Code v\d+\.\d+\.\d+/g, 'Claude Code v0.0.0'],
  [/^Version: \d+\.\d+\.\d+$/g, 'Version: 0.0.0'],
  [/^claude: word1 .*$/gm, 'claude: word1 '],
  [/\b[A-Z][\p{L}-]+ for (?:\d+[hms] ?)+· done \d+:\d\d [AP]M/gu, 'Worked for 0s · done 1:00 AM'],
  [/^[A-Z][\p{L}-]+…(?=$| )/gmu, 'Working…'],
  [/^Tip: .*$/gm, 'Tip: a tip'],
  [/\b\d+:\d\d [AP]M\b/g, '1:00 AM'],
  [/\/cc-socks\/\d+/g, '/cc-socks/1'],
  [/127\.0\.0\.1:\d+/g, '127.0.0.1:1'],
  [/\/plans\/[\w-]+\.md/g, '/plans/a-plan.md'],
  [/\b\d+s\b/g, '0s'],
  // A session's row in /resume: "1. title — 4 seconds ago · bg · main · 173.1KB".
  [
    /^(?<title>\d+\. .* — )\d+ seconds? ago(?<where> · .* · )\d+(?:\.\d+)?KB(?=$| · )/g,
    '$<title>0 seconds ago$<where>0KB',
  ],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, 'a-session-id'],
];

// A line that is only "Waiting…" is a tool call's state, "Answering…" a side question's, not the spinner.
const TOOL_STATES = /^(Waiting|Running|Answering)…$/;

// Shown for a while after a session starts, so a run may catch it or not.
const PASSING = /^effort: /;

/**
 * The screen from its last banner on, without its passing lines: an attach may
 * draw the conversation twice, and whether it does is chance.
 */
export function lastDrawn({ lines, cursor }) {
  const banner = lines.findLastIndex((line) => line.includes('Claude Code v'));
  const drawn = lines
    .map((text, row) => ({ text, row }))
    .slice(Math.max(banner, 0))
    .filter(({ text }) => !PASSING.test(text));
  if (banner >= 0) drawn[0].text = drawn[0].text.slice(drawn[0].text.indexOf('Claude Code v'));
  return {
    lines: drawn.map(({ text }) => text),
    cursor: { x: cursor.x, y: drawn.filter(({ row }) => row < cursor.y).length },
  };
}

/**
 * `lines` with everything a second run would write differently made the same;
 * `places` are the paths to name, `[path, name]`, the deepest first.
 */
export function normalise(lines, places) {
  return lines.map((line) => {
    if (TOOL_STATES.test(line)) return line;
    const placed = places.reduce((out, [path, name]) => out.replaceAll(path, name), line);
    return RULES.reduce((out, [pattern, to]) => out.replace(pattern, to), placed);
  });
}
