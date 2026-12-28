import { beforeEach, describe, expect, it, vi } from 'vitest';

/* Text put in a session's message box from outside: an issue's body, a comment. */

const h = vi.hoisted(() => ({
  shows: true,
  setActiveTask: vi.fn(),
  land: vi.fn(),
}));
vi.mock('../showsConversation', () => ({ showsConversation: () => h.shows }));
vi.mock('@renderer/state/projects', () => ({
  useProjects: { getState: () => ({ setActiveTask: h.setActiveTask }) },
}));
vi.mock('@renderer/state/keyboard', () => ({ focus: { land: h.land } }));
vi.mock('@renderer/platform', () => ({ request: vi.fn(), confirm: vi.fn(), toast: {} }));

const { typeIntoBox } = await import('../typeIntoBox');
const { draftOf, setDraft } = await import('../draftStore');

beforeEach(() => {
  vi.clearAllMocks();
  h.shows = true;
  setDraft('t1', '');
});

describe('typeIntoBox', () => {
  it('opens the task at its box and leaves the text there, unsent and without controls', () => {
    expect(typeIntoBox('t1', '#3 \x1b[201~')).toBe(true);
    expect(draftOf('t1')).toBe('#3 [201~');
    expect(h.setActiveTask).toHaveBeenCalledWith('t1');
    expect(h.land).toHaveBeenCalledWith('agent');
  });

  it('goes after what is there, on a line of its own', () => {
    setDraft('t1', 'look at');
    typeIntoBox('t1', '#3 ');
    typeIntoBox('t1', '#4');
    expect(draftOf('t1')).toBe('look at\n#3 #4');
  });

  it('takes nothing for a task whose terminal shows', () => {
    h.shows = false;
    expect(typeIntoBox('t1', '#3')).toBe(false);
    expect(draftOf('t1')).toBe('');
    expect(h.setActiveTask).not.toHaveBeenCalled();
  });
});
