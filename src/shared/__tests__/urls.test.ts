import { describe, it, expect, vi } from 'vitest';
import {
  adoOrganizationKey,
  githubCliHost,
  githubIssueRef,
  githubRepoUrl,
  isGithubRepoOf,
  linkedItemUrl,
  parseAdoRemote,
  isAdoRemote,
  normalizeAdoProject,
  isAdoRepoOf,
  prOfCheckout,
  prOfRemote,
  providerForRemote,
} from '../urls';

describe('adoOrganizationKey', () => {
  it('is one key for one organization, whatever its case or trailing slash', () => {
    expect(adoOrganizationKey('https://Dev.Azure.com/Org/')).toBe('https://dev.azure.com/org');
    expect(adoOrganizationKey(' https://dev.azure.com/org ')).toBe('https://dev.azure.com/org');
  });
  it('tells another organization or host apart, and refuses what is not https', () => {
    expect(adoOrganizationKey('https://dev.azure.com/other')).not.toBe(
      adoOrganizationKey('https://dev.azure.com/org'),
    );
    expect(adoOrganizationKey('http://dev.azure.com/org')).toBeNull();
    expect(adoOrganizationKey('not a url')).toBeNull();
  });
});

describe('normalizeAdoProject', () => {
  it('decodes a percent-encoded name saved from a remote (the double-encoding 404)', () => {
    expect(normalizeAdoProject('AI%20og%20DT')).toBe('AI og DT');
  });
  it('leaves a plain name alone, trimming whitespace', () => {
    expect(normalizeAdoProject('  AI og DT ')).toBe('AI og DT');
  });
  it('keeps a name that is not valid percent-encoding', () => {
    expect(normalizeAdoProject('50% done')).toBe('50% done');
  });
});

describe('parseAdoRemote', () => {
  it('parses a standard dev.azure.com HTTPS remote', () => {
    expect(parseAdoRemote('https://dev.azure.com/org/proj/_git/repo')).toEqual({
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
      repository: 'repo',
    });
  });

  it('parses an HTTPS remote with the org@ userinfo prefix (ADO clone-dialog default)', () => {
    // Regression: the old regexes rejected the userinfo prefix outright, so the
    // repository was never extracted and both PR features silently failed.
    expect(parseAdoRemote('https://org@dev.azure.com/org/proj/_git/repo')).toEqual({
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
      repository: 'repo',
    });
  });

  it('tolerates a trailing slash and a .git suffix', () => {
    expect(parseAdoRemote('https://dev.azure.com/org/proj/_git/repo/')).toMatchObject({
      repository: 'repo',
    });
    expect(parseAdoRemote('https://dev.azure.com/org/proj/_git/repo.git')).toMatchObject({
      repository: 'repo',
    });
  });

  it('decodes a URL-encoded project name', () => {
    expect(parseAdoRemote('https://dev.azure.com/org/My%20Project/_git/repo')).toMatchObject({
      project: 'My Project',
      repository: 'repo',
    });
  });

  it('parses a remote with no repo segment but leaves repository undefined', () => {
    expect(parseAdoRemote('https://dev.azure.com/org/proj')).toEqual({
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
      repository: undefined,
    });
  });

  it('parses the SSH form (with and without .git)', () => {
    expect(parseAdoRemote('git@ssh.dev.azure.com:v3/org/proj/repo')).toEqual({
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
      repository: 'repo',
    });
    expect(parseAdoRemote('git@ssh.dev.azure.com:v3/org/proj/repo.git')).toMatchObject({
      repository: 'repo',
    });
  });

  it('parses the legacy visualstudio.com form (org is the subdomain)', () => {
    expect(parseAdoRemote('https://org.visualstudio.com/proj/_git/repo')).toEqual({
      organizationUrl: 'https://dev.azure.com/org',
      project: 'proj',
      repository: 'repo',
    });
    expect(parseAdoRemote('https://org@org.visualstudio.com/proj/_git/repo')).toMatchObject({
      organizationUrl: 'https://dev.azure.com/org',
      repository: 'repo',
    });
  });

  it('returns null for non-ADO remotes', () => {
    expect(parseAdoRemote('https://github.com/owner/repo')).toBeNull();
    expect(parseAdoRemote('git@github.com:owner/repo.git')).toBeNull();
    expect(parseAdoRemote('not a url')).toBeNull();
  });

  it('isAdoRemote recognizes the org@ HTTPS form', () => {
    expect(isAdoRemote('https://org@dev.azure.com/org/proj/_git/repo')).toBe(true);
    expect(isAdoRemote('https://github.com/owner/repo')).toBe(false);
    expect(isAdoRemote(null)).toBe(false);
  });
});

describe('providerForRemote', () => {
  it('places GitHub and Azure DevOps remotes', () => {
    expect(providerForRemote('git@github.com:o/r.git')).toBe('github');
    expect(providerForRemote('https://github.com/o/r')).toBe('github');
    expect(providerForRemote('git@ssh.dev.azure.com:v3/org/Proj/repo')).toBe('ado');
    expect(providerForRemote('https://org@dev.azure.com/org/Proj/_git/repo')).toBe('ado');
  });

  it('has no provider without a remote, or on a forge Dash has none for', () => {
    expect(providerForRemote(null)).toBeNull();
    for (const remote of [
      'git@gitlab.com:o/r.git',
      'https://gitlab.example.com/o/r',
      'git@bitbucket.org:o/r.git',
      'https://codeberg.org/o/r',
      'https://git.sr.ht/~o/r',
    ]) {
      expect(providerForRemote(remote)).toBeNull();
    }
  });

  it("keeps a host it can't place on GitHub, which gh resolves (Enterprise, SSH aliases)", () => {
    expect(providerForRemote('git@github-work:o/r.git')).toBe('github');
    expect(providerForRemote('https://github.example.com/o/r.git')).toBe('github');
  });
});

describe('githubCliHost', () => {
  it("names an HTTP(S) or git:// remote's host, an Enterprise one too", () => {
    expect(githubCliHost('https://github.com/o/r.git')).toBe('github.com');
    expect(githubCliHost('https://GHE.corp.example/o/r')).toBe('ghe.corp.example');
    expect(githubCliHost('git://ghe.corp.example/o/r.git')).toBe('ghe.corp.example');
  });

  it('names github.com for github.com and its subdomains, as gh does, ports and all', () => {
    expect(githubCliHost('https://www.github.com/o/r.git')).toBe('github.com');
    expect(githubCliHost('ssh://git@ssh.github.com:443/o/r.git')).toBe('github.com');
    expect(githubCliHost('ssh://git@github.com:22/o/r.git')).toBe('github.com');
  });

  it("names github.com over SSH, and leaves any other SSH host (maybe an alias) to gh's default", () => {
    expect(githubCliHost('git@github.com:o/r.git')).toBe('github.com');
    expect(githubCliHost('ssh://git@github.com/o/r.git')).toBe('github.com');
    expect(githubCliHost('git@github-work:o/r.git')).toBeNull();
    expect(githubCliHost('git@github.com-work:o/r.git')).toBeNull();
    expect(githubCliHost('ssh://git@ghe.corp.example/o/r.git')).toBeNull();
    expect(githubCliHost(null)).toBeNull();
  });
});

describe('githubRepoUrl and linkedItemUrl', () => {
  const issue = { provider: 'github' as const, id: 7, url: '' };

  it("give a github.com repository's page, never a remote's credentials", () => {
    for (const remote of [
      'git@github.com:o/r.git',
      'ssh://git@github.com/o/r',
      'https://user:token@github.com/o/r.git/',
      'https://www.github.com/o/r',
    ]) {
      expect(githubRepoUrl(remote)).toBe('https://github.com/o/r');
      expect(linkedItemUrl(issue, remote)).toBe('https://github.com/o/r/issues/7');
    }
  });

  it('give nothing for a host only gh could confirm is GitHub, or no GitHub at all', () => {
    for (const remote of [
      'https://gitea.example/o/r.git',
      'git://git.example/o/r.git',
      'https://ghe.corp.example/o/r.git',
      'git@ghe.corp.example:o/r.git',
      'git@github-work:o/r.git',
      'https://gitlab.com/o/r',
      null,
    ]) {
      expect(githubRepoUrl(remote)).toBeNull();
      expect(linkedItemUrl(issue, remote)).toBeNull();
    }
  });

  // Timed against itself at a tenth of the input, not in ms: a loaded
  // machine slows both alike. Linear grows about 10x, quadratic about 100x.
  // The small run's best of five leaves out a preempted one; the large one
  // stops at its first run under the bound, so a quadratic parse fails in
  // well under a second and a linear one rarely runs twice.
  it('reads a long hostile remote or URL in linear time', () => {
    const timed = (n: number) => {
      const slashes = '/'.repeat(n);
      const start = performance.now();
      githubRepoUrl(`${slashes}x`);
      githubRepoUrl(`https://github.com/o${slashes}x`);
      githubRepoUrl(`git@github.com:o${slashes}x`);
      githubIssueRef(`https://github.com/o/r/issues/1${slashes}x`);
      return performance.now() - start;
    };
    let small = Infinity;
    for (let i = 0; i < 5; i++) small = Math.min(small, timed(500));
    const bound = Math.max(small, 0.1) * 30;
    let large = Infinity;
    for (let i = 0; i < 3 && large >= bound; i++) large = Math.min(large, timed(5_000));
    expect(large).toBeLessThan(bound);
  });
});

describe('githubIssueRef and isGithubRepoOf', () => {
  it('reads an issue URL on any host, an anchor or query after it too', () => {
    const issue = { host: 'ghe.corp.example', slug: 'o/r', number: 7 };
    expect(githubIssueRef('https://ghe.corp.example/o/r/issues/7')).toEqual(issue);
    expect(githubIssueRef('https://ghe.corp.example/o/r/issues/7/#issuecomment-1')).toEqual(issue);
    expect(githubIssueRef('https://www.github.com/o/r/issues/7?x=1')).toEqual({
      ...issue,
      host: 'github.com',
    });
    expect(githubIssueRef('https://ghe.corp.example/o/r/pull/7')).toBeNull();
    expect(githubIssueRef('https://ghe.corp.example/o/r/issues/0')).toBeNull();
    expect(githubIssueRef('ftp://ghe.corp.example/o/r/issues/7')).toBeNull();
  });

  it("matches the repository's host and owner/repo, the latter without case, and any host for an SSH alias", () => {
    const repo = 'https://ghe.corp.example/o/r';
    expect(isGithubRepoOf({ host: 'ghe.corp.example', slug: 'O/R' }, repo)).toBe(true);
    expect(isGithubRepoOf({ host: 'github.com', slug: 'o/r' }, repo)).toBe(false);
    expect(isGithubRepoOf({ host: 'ghe.corp.example', slug: 'o/x' }, repo)).toBe(false);
    expect(isGithubRepoOf({ host: 'evil.example', slug: 'o/r' }, 'git@github-work:o/r.git')).toBe(
      true,
    );
  });
});

describe('prOfRemote', () => {
  const gh = (number: number) => ({ provider: 'github', number });

  it("reads a GitHub PR URL of the remote's repository, a tab of it too, whatever its case", () => {
    const remote = 'git@github.com:Syv-AI/dash.git';
    expect(prOfRemote('https://github.com/syv-ai/dash/pull/12', remote)).toEqual(gh(12));
    expect(prOfRemote('https://github.com/syv-ai/dash/pull/12/files', remote)).toEqual(gh(12));
    expect(prOfRemote('https://github.com/syv-ai/dash/pull/12?w=1', remote)).toEqual(gh(12));
  });

  it("refuses another repository's PR, another host's, and what isn't a PR", () => {
    const remote = 'https://github.com/o/r.git';
    expect(prOfRemote('https://github.com/o/other/pull/12', remote)).toBeNull();
    expect(prOfRemote('https://ghe.corp.example/o/r/pull/12', remote)).toBeNull();
    expect(prOfRemote('https://github.com/o/r/issues/12', remote)).toBeNull();
    expect(prOfRemote('https://github.com/o/r/pull/0', remote)).toBeNull();
    expect(prOfRemote('not a url', remote)).toBeNull();
    expect(prOfRemote('https://github.com/o/r/pull/12', null)).toBeNull();
    expect(prOfRemote('https://gitlab.com/o/r/pull/12', 'https://gitlab.com/o/r')).toBeNull();
  });

  it("takes any host for a remote on an SSH alias, which names none, and an Enterprise host's own", () => {
    expect(prOfRemote('https://github.com/o/r/pull/3', 'git@github-work:o/r.git')).toEqual(gh(3));
    expect(
      prOfRemote('https://ghe.corp.example/o/r/pull/3', 'https://ghe.corp.example/o/r.git'),
    ).toEqual(gh(3));
  });

  it("reads an Azure DevOps PR URL of the remote's repository, on either host form", () => {
    const remote = 'https://org@dev.azure.com/org/My%20Proj/_git/repo';
    const ado = { provider: 'ado', number: 41 };
    expect(
      prOfRemote('https://dev.azure.com/org/My%20Proj/_git/repo/pullrequest/41', remote),
    ).toEqual(ado);
    expect(
      prOfRemote(
        'https://org.visualstudio.com/My%20Proj/_git/Repo/pullrequest/41?_a=files',
        remote,
      ),
    ).toEqual(ado);
    expect(
      prOfRemote('https://dev.azure.com/org/My%20Proj/_git/other/pullrequest/41', remote),
    ).toBeNull();
    expect(
      prOfRemote('https://dev.azure.com/acme/My%20Proj/_git/repo/pullrequest/41', remote),
    ).toBeNull();
  });
});

describe('isAdoRepoOf', () => {
  const remote = 'https://org@dev.azure.com/org/Proj/_git/repo';

  it("matches the remote's organization, project and name, without case", () => {
    const repo = {
      organizationUrl: 'https://dev.azure.com/ORG',
      project: 'proj',
      repository: 'Repo',
    };
    expect(isAdoRepoOf(repo, remote)).toBe(true);
    expect(isAdoRepoOf({ ...repo, repository: 'other' }, remote)).toBe(false);
    expect(isAdoRepoOf({ ...repo, project: 'P2' }, remote)).toBe(false);
    expect(isAdoRepoOf({ ...repo, organizationUrl: 'https://dev.azure.com/acme' }, remote)).toBe(
      false,
    );
  });

  it('leaves an organization the repository names none of uncompared', () => {
    expect(isAdoRepoOf({ project: 'Proj', repository: 'repo' }, remote)).toBe(true);
    expect(isAdoRepoOf({ project: 'Proj' }, remote)).toBe(false);
  });
});

describe('prOfCheckout', () => {
  const origin = 'git@github.com:me/r.git';

  it("answers origin's PR where gh can't say which repository it resolves", async () => {
    expect(await prOfCheckout('https://github.com/me/r/pull/4', origin, async () => null)).toEqual({
      provider: 'github',
      number: 4,
    });
  });

  it("answers none for origin's own PR in a fork checkout, whose PRs are read upstream", async () => {
    const ghRepoUrl = async () => 'https://github.com/up/r';
    expect(await prOfCheckout('https://github.com/me/r/pull/4', origin, ghRepoUrl)).toBeNull();
  });

  it("answers the PR of the repository gh resolves for a fork checkout, and no other's", async () => {
    const ghRepoUrl = async () => 'https://github.com/up/r';
    expect(await prOfCheckout('https://github.com/up/r/pull/30', origin, ghRepoUrl)).toEqual({
      provider: 'github',
      number: 30,
    });
    expect(await prOfCheckout('https://github.com/else/r/pull/30', origin, ghRepoUrl)).toBeNull();
  });

  it('asks gh nothing on Azure DevOps', async () => {
    const ghRepoUrl = vi.fn(async () => 'https://github.com/up/r');
    const remote = 'https://dev.azure.com/org/Proj/_git/repo';
    expect(await prOfCheckout('https://github.com/up/r/pull/30', remote, ghRepoUrl)).toBeNull();
    expect(ghRepoUrl).not.toHaveBeenCalled();
  });
});
