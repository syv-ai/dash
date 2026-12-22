import { describe, it, expect } from 'vitest';
import type { BypassAvailability } from '@shared/types';
import {
  bypassUnavailableReason,
  liveModelDiffers,
  planSessionSettingChange,
  sessionModeNote,
  sessionModelNote,
  type SessionSettingChange,
  type SessionSettingsOf,
} from '../sessionSettingPlan';
import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

const AVAILABLE = { available: true } as const;
const TASK: SessionSettingsOf = {
  id: 't1',
  permissionMode: 'auto',
  model: 'haiku',
  dashAccess: false,
  extraArgs: '--chrome',
  addDirs: ['/lib'],
  effort: null,
  env: { SEAT: 'saved' },
  denyInsteadOfPrompting: false,
};

const plan = (
  change: SessionSettingChange,
  hasSession: boolean,
  bypass: BypassAvailability | null = null,
) => planSessionSettingChange({ task: TASK, change, hasSession, bypass });

describe('planSessionSettingChange', () => {
  it('does nothing for the value the task already has, whichever setting', () => {
    expect(plan({ setting: 'permissionMode', to: 'auto' }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'model', to: 'haiku' }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'dashAccess', to: false }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'extraArgs', to: ' --chrome ' }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'effort', to: null }, true)).toEqual({ kind: 'none' });
  });

  it('restarts for a changed env: a new value, a var added or removed; keeping every saved one is no change', () => {
    expect(plan({ setting: 'env', to: { SEAT: null } }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'env', to: { SEAT: 'lead' } }, true)).toMatchObject({ kind: 'apply' });
    expect(plan({ setting: 'env', to: { SEAT: null, X: '1' } }, true)).toMatchObject({
      kind: 'apply',
      restart: true,
      confirm: {
        title: 'Restart with these environment variables?',
        message: 'Changing them restarts the session, which resumes the same conversation.',
      },
    });
    expect(plan({ setting: 'env', to: {} }, true)).toMatchObject({
      confirm: { title: 'Drop the environment variables?' },
    });
  });

  it('restarts for new folders, comparing the lists once normalized', () => {
    expect(plan({ setting: 'addDirs', to: [' /lib', ''] }, true)).toEqual({ kind: 'none' });
    expect(plan({ setting: 'addDirs', to: ['/lib', '/docs'] }, true)).toMatchObject({
      kind: 'apply',
      restart: true,
      confirm: { title: 'Restart with these folders?' },
    });
    expect(plan({ setting: 'addDirs', to: [] }, true)).toMatchObject({
      confirm: { title: 'Drop the added folders?' },
    });
  });

  it('restarts for new extra arguments, and treats a blank line as none', () => {
    expect(plan({ setting: 'extraArgs', to: '--chrome --verbose' }, true)).toMatchObject({
      kind: 'apply',
      restart: true,
      confirm: {
        title: 'Restart with these extra arguments?',
        message: 'Changing them restarts the session, which resumes the same conversation.',
      },
    });
    expect(plan({ setting: 'extraArgs', to: '  ' }, true)).toMatchObject({
      confirm: { title: 'Drop the extra arguments?' },
    });
    expect(
      planSessionSettingChange({
        task: { ...TASK, extraArgs: null },
        change: { setting: 'extraArgs', to: '' },
        hasSession: true,
        bypass: null,
      }),
    ).toEqual({ kind: 'none' });
  });

  it('restarts a task with a session into Yolo, after a confirm that says both', () => {
    const p = plan({ setting: 'permissionMode', to: 'bypassPermissions' }, true, AVAILABLE);
    expect(p).toMatchObject({ kind: 'apply', restart: true });
    if (p.kind !== 'apply') throw new Error('unreachable');
    expect(p.confirm?.message).toMatch(/skips every permission prompt/);
    expect(p.confirm?.message).toMatch(/restarts the session.*same conversation/);
    expect(p.confirm?.confirmLabel).toBe('Restart in Yolo');
  });

  it("tells the person what Yolo stops asking for in the orchestrator, every project's dashctl writes included", () => {
    const yolo = { setting: 'permissionMode', to: 'bypassPermissions' } as const;
    const confirmOf = (id: string) => {
      const p = planSessionSettingChange({
        task: { ...TASK, id },
        change: yolo,
        hasSession: true,
        bypass: AVAILABLE,
      });
      if (p.kind !== 'apply') throw new Error('unreachable');
      return p.confirm!;
    };
    const orchestrator = confirmOf(ORCHESTRATOR_TASK_ID);
    expect(orchestrator.title).toBe('Switch the orchestrator to Yolo?');
    for (const said of [
      /dashctl write in every project/,
      /deleting their branches/,
      /adding and configuring projects/,
      /files in Dash's data folder/,
      /from a task, or a message from another Claude Code session .* acted on without asking/,
      /restarts the session/,
    ]) {
      expect(orchestrator.message).toMatch(said);
    }
    const task = confirmOf('t1');
    expect(task.title).toBe('Switch this task to Yolo?');
    expect(task.message).toMatch(/^Yolo skips every permission prompt: Claude runs edits/);
    expect(task.message).not.toMatch(/dashctl/);
  });

  it('still confirms Yolo for a task with no session, without a restart', () => {
    const p = plan({ setting: 'permissionMode', to: 'bypassPermissions' }, false, AVAILABLE);
    expect(p).toMatchObject({ kind: 'apply', restart: false });
    if (p.kind !== 'apply') throw new Error('unreachable');
    expect(p.confirm?.message).not.toMatch(/restarts/);
  });

  it('blocks Yolo when a setting turns it off or the warning was never accepted', () => {
    expect(
      plan({ setting: 'permissionMode', to: 'bypassPermissions' }, true, {
        available: false,
        reason: 'disabled',
        managed: true,
      }),
    ).toMatchObject({ kind: 'blocked', reason: expect.stringMatching(/organization/) });
    expect(
      plan({ setting: 'permissionMode', to: 'bypassPermissions' }, false, {
        available: false,
        reason: 'not-accepted',
      }),
    ).toMatchObject({ kind: 'blocked' });
  });

  it.each<[SessionSettingChange, string]>([
    [{ setting: 'permissionMode', to: 'acceptEdits' }, 'Switch this task to Accept edits?'],
    [{ setting: 'model', to: 'sonnet' }, 'Switch this task to Sonnet?'],
    [{ setting: 'model', to: 'default' }, 'Switch this task to Default?'],
    [{ setting: 'dashAccess', to: true }, 'Turn on Dash access?'],
    [{ setting: 'effort', to: 'ultracode' }, 'Switch this task to Ultracode effort?'],
    [{ setting: 'denyInsteadOfPrompting', to: true }, 'Deny instead of prompting?'],
  ])('restarts a session for %o, since the job keeps its old flags', (change, title) => {
    expect(plan(change, true)).toEqual({
      kind: 'apply',
      restart: true,
      confirm: {
        title,
        message: 'Switching restarts the session, which resumes the same conversation.',
        confirmLabel: 'Restart session',
      },
    });
  });

  it.each<[SessionSettingChange, string]>([
    [{ setting: 'permissionMode', to: 'acceptEdits' }, 'Switch the orchestrator to Accept edits?'],
    [{ setting: 'model', to: 'sonnet' }, 'Switch the orchestrator to Sonnet?'],
    [{ setting: 'effort', to: 'ultracode' }, 'Switch the orchestrator to Ultracode effort?'],
    [{ setting: 'effort', to: null }, "Switch the orchestrator to Settings' effort?"],
  ])('names the orchestrator, not a task, when its restart asks about %o', (change, title) => {
    const p = planSessionSettingChange({
      task: { ...TASK, id: ORCHESTRATOR_TASK_ID, effort: 'low' },
      change,
      hasSession: true,
      bypass: null,
    });
    expect(p).toMatchObject({ kind: 'apply', confirm: { title } });
  });

  it('saves without a word when there is no session to restart', () => {
    expect(plan({ setting: 'model', to: 'sonnet' }, false)).toEqual({
      kind: 'apply',
      restart: false,
      confirm: null,
    });
    expect(plan({ setting: 'dashAccess', to: true }, false)).toEqual({
      kind: 'apply',
      restart: false,
      confirm: null,
    });
  });
});

describe('bypassUnavailableReason', () => {
  it('has none while unknown or available', () => {
    expect(bypassUnavailableReason(null)).toBeNull();
    expect(bypassUnavailableReason(AVAILABLE)).toBeNull();
  });

  it('names the setting, and whose it is', () => {
    expect(
      bypassUnavailableReason({ available: false, reason: 'disabled', managed: false }),
    ).toMatch(/A Claude Code settings file.*disableBypassPermissionsMode/);
  });
});

describe('sessionModeNote', () => {
  it("speaks only when the session's mode isn't the task's", () => {
    expect(sessionModeNote('auto', undefined)).toBeUndefined();
    expect(sessionModeNote('auto', 'auto')).toBeUndefined();
    expect(sessionModeNote('bypassPermissions', 'auto')).toBe('The session is in Auto now.');
    expect(sessionModeNote('default', 'plan')).toBe('The session is in Plan now.');
  });
});

describe('sessionModelNote', () => {
  it("speaks only when the session's model isn't the task's family", () => {
    expect(sessionModelNote('sonnet', null)).toBeUndefined();
    expect(sessionModelNote('sonnet', 'Sonnet 4.6')).toBeUndefined();
    expect(sessionModelNote('sonnet', 'Haiku 4.5')).toBe('The session is on Haiku 4.5 now.');
  });

  it('never calls a task on the default model mismatched: it names no family', () => {
    expect(liveModelDiffers('default', 'Opus 5.5')).toBe(false);
  });
});
