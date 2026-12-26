import { describe, expect, it } from 'vitest';
import { choicesFor, DEFAULT_CHOICES, deleteOptions, type HeldChoices } from '../deleteChoices';

// The delete dialog's choices as the shown task changes (race #220): what
// useDeleteChoices holds after each render, the dialog staying mounted.
const edited: HeldChoices = {
  taskId: 'a',
  choices: {
    deleteWorktreeDir: false,
    deleteLocalBranch: false,
    deleteRemoteBranch: true,
    archiveUnder: true,
  },
};

describe('choicesFor', () => {
  it('keeps the choices made for the task shown', () => {
    expect(choicesFor(edited, 'a')).toBe(edited);
  });

  it('switching the task resets the choices to the defaults', () => {
    expect(choicesFor(edited, 'b')).toEqual({ taskId: 'b', choices: DEFAULT_CHOICES });
  });

  it('A → B → A starts back at the defaults', () => {
    const onB = choicesFor(edited, 'b');
    expect(choicesFor(onB, 'a')).toEqual({ taskId: 'a', choices: DEFAULT_CHOICES });
  });
});

describe('deleteOptions', () => {
  const worktree = { deleteWorktreeDir: true, deleteLocalBranch: true, deleteRemoteBranch: false };

  it('moves the tasks under it out unless the box is ticked', () => {
    const of = { useWorktree: true, under: 2 };
    expect(deleteOptions(DEFAULT_CHOICES, of)).toEqual({ ...worktree, tasksUnder: 'moveOut' });
    expect(deleteOptions({ ...DEFAULT_CHOICES, archiveUnder: true }, of)).toEqual({
      ...worktree,
      tasksUnder: 'archive',
    });
  });

  it('says only what the task has: no worktree, no tasks under it', () => {
    expect(deleteOptions(DEFAULT_CHOICES, { useWorktree: true, under: 0 })).toEqual(worktree);
    expect(deleteOptions(DEFAULT_CHOICES, { useWorktree: false, under: 1 })).toEqual({
      tasksUnder: 'moveOut',
    });
    expect(deleteOptions(DEFAULT_CHOICES, { useWorktree: false, under: 0 })).toBeUndefined();
  });
});
