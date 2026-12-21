import { describe, expect, it } from 'vitest';
import { createdPrs, opensPr, type ToolCall } from '../createdPrs';

const GH = 'git@github.com:o/r.git';
const ADO = 'https://dev.azure.com/org/Proj/_git/repo';
const bash = (command: string, response: unknown): ToolCall => ({
  name: 'Bash',
  input: { command, description: 'Open the PR' },
  response,
});
const out = (stdout: string, stderr = '') => ({
  stdout,
  stderr,
  interrupted: false,
  isImage: false,
});
const gh = (number: number) => `https://github.com/o/r/pull/${number}`;
const ado = (number: number) => ({ provider: 'ado', number });

/** `az repos pr create`'s answer (its documented fields, trimmed), printed as az does. */
const azAnswer = (repo = 'repo', project = 'Proj', org = 'org', description = '') =>
  JSON.stringify(
    {
      description,
      pullRequestId: 41,
      status: 'active',
      url: `https://dev.azure.com/${org}/6f0e/_apis/git/repositories/9a1c/pullRequests/41`,
      repository: {
        id: '9a1c',
        name: repo,
        url: `https://dev.azure.com/${org}/6f0e/_apis/git/repositories/9a1c`,
        project: { id: '6f0e', name: project },
      },
    },
    null,
    2,
  );

describe('createdPrs', () => {
  // Each PR as its ref when it is origin's, else as the URL left to the caller.
  it.each<[string, ToolCall, string, unknown[]]>([
    [
      "gh's URL on stdout",
      bash('gh pr create --fill', out('https://github.com/o/r/pull/12\n')),
      GH,
      [gh(12)],
    ],
    [
      "gh's existing PR on stderr",
      bash(
        'gh pr create --fill',
        out(
          '',
          'a pull request for branch "feat" into branch "main" already exists:\nhttps://github.com/o/r/pull/12\n',
        ),
      ),
      GH,
      [gh(12)],
    ],
    // The shape of a failed call's response, its error text: `Exit code N`,
    // then the command's output, stdout and stderr mixed (PostToolUseFailure, live).
    [
      "a failed call's error text with the PR its chain opened before failing",
      bash(
        'gh pr create --fill && gh pr checks --watch',
        'Exit code 1\nhttps://github.com/o/r/pull/12\nci\tfail\t1m\thttps://github.com/o/r/actions/runs/9',
      ),
      GH,
      [gh(12)],
    ],
    [
      "a failed call's error text with no PR in it",
      bash('gh pr create --fill', 'Exit code 1\nno commits between main and feat'),
      GH,
      [],
    ],
    [
      "a failed call's error text naming the branch's existing PR",
      bash(
        'gh pr create --fill',
        'Exit code 1\na pull request for branch "feat" into branch "main" already exists:\nhttps://github.com/o/r/pull/12',
      ),
      GH,
      [gh(12)],
    ],
    [
      'a URL line in another response shape (a plain string)',
      bash('gh pr create --fill', 'Warning: 1 uncommitted change\nhttps://github.com/o/r/pull/12'),
      GH,
      [gh(12)],
    ],
    [
      'a URL line in a nested field',
      bash('gh pr create --fill', { result: { lines: ['https://github.com/o/r/pull/12'] } }),
      GH,
      [gh(12)],
    ],
    [
      'a URL inside a line, not on its own',
      bash('gh pr create --fill', out('Created https://github.com/o/r/pull/12 for you\n')),
      GH,
      [],
    ],
    [
      "another repository's PR, left to the caller",
      bash('gh pr create -R o/other --fill', out('https://github.com/o/other/pull/3\n')),
      GH,
      ['https://github.com/o/other/pull/3'],
    ],
    [
      "gh's global flags before pr, and env assignments before gh",
      bash(
        'GH_HOST=github.com gh --repo o/r pr create --fill',
        out('https://github.com/o/r/pull/12'),
      ),
      GH,
      [gh(12)],
    ],
    [
      'a command that opens no PR',
      bash('gh pr view 12 --json url', out('https://github.com/o/r/pull/12\n')),
      GH,
      [],
    ],
    [
      'a command that only names gh pr create, as a commit message',
      bash('git commit -m "docs: run gh pr create"', out('https://github.com/o/r/pull/12\n')),
      GH,
      [],
    ],
    [
      'a tool that runs no shell',
      {
        name: 'Read',
        input: { command: 'gh pr create' },
        response: 'https://github.com/o/r/pull/9',
      },
      GH,
      [],
    ],
    [
      'a chained command',
      bash(
        'cd ../wt-feature && git push -u origin feat && gh pr create --title x --body y',
        out('https://github.com/o/r/pull/14\n'),
      ),
      GH,
      [gh(14)],
    ],
    [
      "a PR listing after it: only gh pr create's line",
      bash(
        'gh pr create --fill && gh pr list --json url',
        out('https://github.com/o/r/pull/14\n[{"url":"https://github.com/o/r/pull/3"}]\n'),
      ),
      GH,
      [gh(14)],
    ],
    [
      'a dry run, whose body names another PR on a line of its own',
      bash(
        'gh pr create --dry-run --title x --body "https://github.com/o/r/pull/5"',
        out('Would have created a Pull Request with:\nbody:\nhttps://github.com/o/r/pull/5\n'),
      ),
      GH,
      [],
    ],
    [
      'a heredoc body naming another PR, which only the command holds',
      bash(
        'gh pr create --title "Follow-up" --body "$(cat <<\'EOF\'\nFollows https://github.com/o/r/pull/5\nEOF\n)"',
        out('https://github.com/o/r/pull/15\n'),
      ),
      GH,
      [gh(15)],
    ],
    [
      "az's JSON answer on stdout",
      bash('az repos pr create --source-branch feat --output json', out(azAnswer())),
      ADO,
      [ado(41)],
    ],
    [
      "az's answer after git's tracking line, and before a trailing echo's",
      bash(
        'git push -u origin feat && az repos pr create -s feat && echo done',
        out(`branch 'feat' set up to track 'origin/feat'.\n${azAnswer()}\ndone\n`),
      ),
      ADO,
      [ado(41)],
    ],
    [
      "az's answer whose description names another PR",
      bash(
        'az repos pr create -s feat',
        out(
          azAnswer('repo', 'Proj', 'org', 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/7'),
        ),
      ),
      ADO,
      [ado(41)],
    ],
    [
      "az's global flags before repos",
      bash('az --only-show-errors repos pr create -s feat', out(azAnswer())),
      ADO,
      [ado(41)],
    ],
    [
      "az's answer for another repository",
      bash('az repos pr create -s feat', out(`${azAnswer('other')}\n`)),
      ADO,
      [],
    ],
    ['…another project', bash('az repos pr create -s feat', out(azAnswer('repo', 'P2'))), ADO, []],
    [
      '…another organization',
      bash('az repos pr create -s feat', out(azAnswer('repo', 'Proj', 'acme'))),
      ADO,
      [],
    ],
    [
      "az's table output, which names no repository (a known limit)",
      bash(
        'az repos pr create -s feat -o table',
        out('ID    Created\n----  ----------\n41    2026-12-21\n'),
      ),
      ADO,
      [],
    ],
    [
      'one PR named twice',
      bash(
        'gh pr create --fill',
        out('https://github.com/o/r/pull/12\n', 'https://github.com/o/r/pull/12'),
      ),
      GH,
      [gh(12)],
    ],
    [
      'a project with no remote',
      bash('gh pr create', out('https://github.com/o/r/pull/1')),
      '',
      [],
    ],
  ])('%s', (_name, call, remote, want) => {
    expect(createdPrs(call, remote || null).map((c) => ('pr' in c ? c.pr : c.url))).toEqual(want);
  });

  it('reads a long run of quoted assignments in linear time', () => {
    const env = Array.from({ length: 400 }, (_, i) => `VAR_${i}="value ${i}"`).join('\n');
    const started = performance.now();
    expect(opensPr(bash(`cat > .env <<'EOF'\n${env}\nEOF`, ''))).toBe(false);
    expect(opensPr(bash(`${env.split('\n').join(' ')} gh pr create --fill`, ''))).toBe(true);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('takes --dry-run as the flag only, not as words in a quoted title', () => {
    expect(opensPr(bash('gh pr create --title "try --dry-run later" --fill', ''))).toBe(true);
    expect(opensPr(bash("gh pr create --title 'x' --dry-run", ''))).toBe(false);
  });

  it('tells a call that opens a PR, cheaply, before anything is looked up', () => {
    expect(opensPr(bash('cd x; gh pr create', ''))).toBe(true);
    expect(opensPr(bash('(az repos pr create -s feat)', ''))).toBe(true);
    expect(opensPr(bash('gh pr create --dry-run', ''))).toBe(false);
    expect(opensPr(bash('echo gh pr create', ''))).toBe(false);
  });
});
