import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DASH_SKILL_DIR,
  FEEDBACK_SKILL_DIR,
  FEEDBACK_TEMPLATE,
  REVIEW_SKILL_DIR,
  dashSkill,
  feedbackSkill,
  reviewSkill,
  syncTaskSkills,
} from '../taskSkills';

let repo: string;
const skill = (dir = DASH_SKILL_DIR) => path.join(repo, dir, 'SKILL.md');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const sync = (dashAccess: boolean, dashctl: string | null = null) =>
  syncTaskSkills(repo, { dashAccess, scope: 'task', dashctl, dashVersion: '0.19.0' });

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-skill-'));
  git('init', '-q');
});
afterEach(() => removeDir(repo));

describe('syncTaskSkills', () => {
  it('writes all three skills with Dash access on, kept out of git status', async () => {
    await sync(true);
    expect(fs.readFileSync(skill(), 'utf8')).toBe(dashSkill(null, 'task'));
    expect(fs.readFileSync(skill(REVIEW_SKILL_DIR), 'utf8')).toBe(reviewSkill(null));
    expect(fs.readFileSync(skill(FEEDBACK_SKILL_DIR), 'utf8')).toBe(feedbackSkill('0.19.0'));
    expect(git('status', '--porcelain')).toBe('');
    // Again: no exclude line is added twice.
    await sync(true);
    const exclude = fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
    for (const name of ['dash', 'dash-review', 'dash-feedback']) {
      const line = `/.claude/skills/${name}/`;
      expect(exclude.split('\n').filter((l) => l === line)).toHaveLength(1);
    }
  });

  it("keeps a task worktree's skills out of its git status, through the repo's shared excludes", async () => {
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one');
    git('worktree', 'add', '-q', '-b', 'task', '.claude/worktrees/task');
    const worktree = path.join(repo, '.claude', 'worktrees', 'task');
    await syncTaskSkills(worktree, {
      dashAccess: true,
      scope: 'task',
      dashctl: null,
      dashVersion: '0.19.0',
    });
    expect(fs.existsSync(path.join(worktree, DASH_SKILL_DIR, 'SKILL.md'))).toBe(true);
    expect(
      execFileSync('git', ['status', '--porcelain'], { cwd: worktree, encoding: 'utf8' }),
    ).toBe('');
  });

  it('writes no excludes for a pruned worktree, whose git folder is gone', async () => {
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one');
    git('worktree', 'add', '-q', '-b', 'task', '.claude/worktrees/task');
    const worktree = path.join(repo, '.claude', 'worktrees', 'task');
    const gitDir = path.join(repo, '.git', 'worktrees', 'task');
    await removeDir(gitDir);
    await syncTaskSkills(worktree, {
      dashAccess: true,
      scope: 'task',
      dashctl: null,
      dashVersion: '0.19.0',
    });
    expect(fs.existsSync(gitDir)).toBe(false);
  });

  it('gives every task the feedback skill, Dash access or not', async () => {
    await sync(false);
    expect(fs.existsSync(skill())).toBe(false);
    expect(fs.readFileSync(skill(FEEDBACK_SKILL_DIR), 'utf8')).toBe(feedbackSkill('0.19.0'));
    expect(git('status', '--porcelain')).toBe('');
  });

  it('turns the one skill an earlier Dash wrote into two, and removes both when access is off', async () => {
    fs.mkdirSync(path.dirname(skill()), { recursive: true });
    fs.writeFileSync(
      skill(),
      '---\nname: dash\n---\n\n<!-- Written by Dash: rewritten each time the session starts. -->\n\n## Reviewing a PR\n',
    );
    await sync(true);
    expect(fs.readFileSync(skill(), 'utf8')).toBe(dashSkill(null, 'task'));
    expect(fs.readFileSync(skill(REVIEW_SKILL_DIR), 'utf8')).toBe(reviewSkill(null));
    await sync(false);
    expect(fs.existsSync(path.join(repo, DASH_SKILL_DIR))).toBe(false);
    expect(fs.existsSync(path.join(repo, REVIEW_SKILL_DIR))).toBe(false);
    expect(fs.existsSync(skill(FEEDBACK_SKILL_DIR))).toBe(true);
  });

  it('keeps the skills for the last of two tasks that start in one checkout at once', async () => {
    await sync(true);
    await Promise.all([sync(false), sync(true)]);
    expect(fs.existsSync(skill())).toBe(true);
    expect(fs.existsSync(skill(REVIEW_SKILL_DIR))).toBe(true);
  });

  it("leaves the repo's own skills of the same names alone", async () => {
    for (const dir of [DASH_SKILL_DIR, REVIEW_SKILL_DIR, FEEDBACK_SKILL_DIR]) {
      fs.mkdirSync(path.dirname(skill(dir)), { recursive: true });
      fs.writeFileSync(skill(dir), '# ours');
    }
    await sync(true);
    await sync(false);
    expect(fs.readFileSync(skill(), 'utf8')).toBe('# ours');
    expect(fs.readFileSync(skill(REVIEW_SKILL_DIR), 'utf8')).toBe('# ours');
    expect(fs.readFileSync(skill(FEEDBACK_SKILL_DIR), 'utf8')).toBe('# ours');
  });

  it("names dashctl's own path, for a session whose PATH lacks it", async () => {
    await sync(true, '/data/control/bin/dashctl');
    for (const dir of [DASH_SKILL_DIR, REVIEW_SKILL_DIR]) {
      expect(fs.readFileSync(skill(dir), 'utf8')).toContain(
        'run it by its path, in double quotes: `"/data/control/bin/dashctl"`',
      );
    }
    for (const text of [dashSkill(null, 'task'), reviewSkill(null)]) {
      expect(text).not.toContain('run it by its path');
    }
  });
});

describe('dashSkill', () => {
  it('names the commands that read and watch the machine, to either agent', () => {
    for (const scope of ['task', 'orchestrator'] as const) {
      expect(dashSkill(null, scope)).toContain('`dashctl system get`');
      expect(dashSkill(null, scope)).toContain('`dashctl system watch`');
    }
  });

  it("tells a task it sees its own project's tasks, and the orchestrator every project", () => {
    const task = dashSkill(null, 'task');
    const orchestrator = dashSkill(null, 'orchestrator');
    expect(task).toContain('in this project only');
    expect(task).toContain('in its own checkout (often a git worktree)');
    expect(task).toContain('`--project` is your own project');
    expect(orchestrator).toContain(
      "You see every project in this Dash that isn't archived, and every task in them.",
    );
    expect(orchestrator).toContain("in Dash's own scratch folder");
    expect(orchestrator).toContain('`--project` names any project');
    expect(orchestrator).toContain('`dashctl projects list`');
    for (const line of ['in this project only', 'your own project', 'its own checkout']) {
      expect(orchestrator).not.toContain(line);
    }
  });

  it("names the task's share of the cores, to cap a heavy run with", () => {
    for (const scope of ['task', 'orchestrator'] as const) {
      expect(dashSkill(null, scope)).toContain('--maxWorkers=${DASH_CPU_BUDGET:-2}');
    }
  });

  it('names the flag that starts a task with Remote Control on, and where to read whether it is', () => {
    for (const scope of ['task', 'orchestrator'] as const) {
      expect(dashSkill(null, scope)).toContain('`--remote-control`');
      expect(dashSkill(null, scope)).toContain('`dashctl tasks get` says in `remoteControl`');
    }
  });

  it('writes the scope it is given into the checkout', async () => {
    await syncTaskSkills(repo, {
      dashAccess: true,
      scope: 'orchestrator',
      dashctl: null,
      dashVersion: '0.19.0',
    });
    expect(fs.readFileSync(skill(), 'utf8')).toBe(dashSkill(null, 'orchestrator'));
  });
});

describe('reviewSkill', () => {
  it('holds the review workflow, which the dash skill only points to', () => {
    for (const scope of ['task', 'orchestrator'] as const) {
      const dash = dashSkill(null, scope);
      expect(dash).toContain('use the `dash-review` skill');
      expect(dash).not.toContain('drafts-create');
    }
    expect(reviewSkill(null)).toContain('drafts-create');
    expect(reviewSkill(null)).toMatch(/^---\nname: dash-review\n/);
  });
});

describe('feedbackSkill', () => {
  it("files on Dash's own issue form, with the running Dash's version", () => {
    const text = feedbackSkill('0.19.0');
    expect(text).toContain(`issues/new?template=${FEEDBACK_TEMPLATE}&title=`);
    expect(text).toContain('Dash 0.19.0');
    expect(text).toContain('gh issue create -R syv-ai/dash --label agent-feedback');
  });

  it("asks for the form's own fields, and offers its kinds verbatim", () => {
    const form = fs.readFileSync(
      path.join(__dirname, '../../../../../.github/ISSUE_TEMPLATE', FEEDBACK_TEMPLATE),
      'utf8',
    );
    const text = feedbackSkill('0.19.0');
    for (const id of ['kind', 'feedback', 'context']) {
      expect(form).toContain(`id: ${id}`);
      expect(text).toContain(`&${id}=<${id}>`);
    }
    const kinds = [...form.matchAll(/^ {8}- (.+)$/gm)].map((m) => m[1]!);
    expect(kinds).toHaveLength(4);
    for (const kind of kinds) expect(text).toContain(`\`${kind}\``);
    expect(form).toContain('labels: [agent-feedback]');
  });
});
