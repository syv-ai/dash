import { describe, expect, it } from 'vitest';
import { choicesFor, DEFAULT_CHOICES, type HeldChoices } from '../deleteChoices';

// The delete dialog's choices as the shown task changes (race #220): what
// useDeleteChoices holds after each render, the dialog staying mounted.
const edited: HeldChoices = {
  taskId: 'a',
  choices: { deleteWorktreeDir: false, deleteLocalBranch: false, deleteRemoteBranch: true },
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
