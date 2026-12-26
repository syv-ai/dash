import { beforeEach, describe, expect, it, vi } from 'vitest';

/* Text put in a session's message box from outside: an issue's body, a comment. */

const h = vi.hoisted(() => ({
  shows: true,
  typeIntoTerminal: vi.fn(() => Promise.resolve(false)),
  setActiveTask: vi.fn(),
  land: vi.fn(),
}));
vi.mock('../showsConversation', () => ({ showsConversation: () => h.shows }));
vi.mock('@renderer/features/terminal/browser', () => ({ typeIntoTerminal: h.typeIntoTerminal }));
vi.mock('@renderer/state/projects', () => ({
  useProjects: { getState: () => ({ setActiveTask: h.setActiveTask }) },
}));
vi.mock('@renderer/state/keyboard', () => ({ focus: { land: h.land } }));
vi.mock('@renderer/platform', () => ({ request: vi.fn(), confirm: vi.fn(), toast: {} }));

const { typeIntoTask } = await import('../typeIntoTask');
const { draftOf, setDraft } = await import('../dockStore');

beforeEach(() => {
  vi.clearAllMocks();
  h.shows = true;
  setDraft('t1', '');
});

describe('typeIntoTask', () => {
  it('opens the task at its box and leaves the text there, unsent and without controls', async () => {
    expect(await typeIntoTask('t1', '#3 \x1b[201~')).toBe(true);
    expect(draftOf('t1')).toBe('#3 [201~');
    expect(h.setActiveTask).toHaveBeenCalledWith('t1');
    expect(h.land).toHaveBeenCalledWith('agent');
  });

  it('goes after what is there, on a line of its own', async () => {
    setDraft('t1', 'look at');
    await typeIntoTask('t1', '#3 ');
    await typeIntoTask('t1', '#4');
    expect(draftOf('t1')).toBe('look at\n#3 #4');
  });

  it('types into the terminal where that shows, and says what it says', async () => {
    h.shows = false;
    expect(await typeIntoTask('t1', '#3')).toBe(false);
    expect(h.typeIntoTerminal).toHaveBeenCalledWith('t1', '#3');
    expect(draftOf('t1')).toBe('');
  });
});
