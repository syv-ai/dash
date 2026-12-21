import { describe, expect, it } from 'vitest';
import { createdPrs, type ToolCall } from '../createdPrs';

const GH = 'git@github.com:o/r.git';
const ADO = 'https://dev.azure.com/org/Proj/_git/repo';
const bash = (command: string, response: unknown): ToolCall => ({
  name: 'Bash',
  input: { command, description: 'Open the PR' },
  response,
});
const out = (stdout: string) => ({ stdout, stderr: '', interrupted: false, isImage: false });
const gh = (number: number) => ({ provider: 'github', number });

/** `az repos pr create`'s answer (its documented fields, trimmed). */
const azAnswer = (repo = 'repo', project = 'Proj', org = 'org') =>
  JSON.stringify({
    pullRequestId: 41,
    status: 'active',
    url: `https://dev.azure.com/${org}/6f0e/_apis/git/repositories/9a1c/pullRequests/41`,
    repository: {
      id: '9a1c',
      name: repo,
      url: `https://dev.azure.com/${org}/6f0e/_apis/git/repositories/9a1c`,
      project: { id: '6f0e', name: project },
    },
  });

describe('createdPrs', () => {
  it.each<[string, ToolCall, string, unknown[]]>([
    [
      "gh's URL on stdout",
      bash('gh pr create --fill', out('https://github.com/o/r/pull/12\n')),
      GH,
      [gh(12)],
    ],
    [
      'a URL in another response shape (a plain string)',
      bash('gh pr create --fill', 'Warning: 1 uncommitted change\nhttps://github.com/o/r/pull/12.'),
      GH,
      [gh(12)],
    ],
    [
      'a URL in a nested field',
      bash('gh pr create --fill', { result: { lines: ['https://github.com/o/r/pull/12'] } }),
      GH,
      [gh(12)],
    ],
    [
      "another repository's PR",
      bash('gh pr create -R o/other --fill', out('https://github.com/o/other/pull/3\n')),
      GH,
      [],
    ],
    [
      'a command that opens no PR',
      bash('gh pr view 12 --json url', out('https://github.com/o/r/pull/12\n')),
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
      [{ provider: 'ado', number: 41 }],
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
      "an Azure DevOps PR's web URL",
      bash(
        'az repos pr create -s feat --open',
        out('Opened https://dev.azure.com/org/Proj/_git/repo/pullrequest/42'),
      ),
      ADO,
      [{ provider: 'ado', number: 42 }],
    ],
    [
      'one PR named twice',
      bash(
        'gh pr create --fill',
        out('https://github.com/o/r/pull/12\nhttps://github.com/o/r/pull/12'),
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
    expect(createdPrs(call, remote || null)).toEqual(want);
  });
});
