import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const typeIntoTerminal = vi.hoisted(() => vi.fn(() => Promise.resolve(false)));
vi.mock('../typeIntoTerminal', () => ({ typeIntoTerminal }));

const { setTaskTyper, typeIntoTask } = await import('../typeIntoTask');

beforeEach(() => vi.clearAllMocks());
afterEach(() => setTaskTyper(null));

it('types into the terminal, and says what it says', async () => {
  expect(await typeIntoTask('t1', '#3')).toBe(false);
  expect(typeIntoTerminal).toHaveBeenCalledWith('t1', '#3');
});

it('leaves the text to what shows the session in place of the terminal', async () => {
  const typer = vi.fn(() => true);
  setTaskTyper(typer);
  expect(await typeIntoTask('t1', '#3')).toBe(true);
  expect(typer).toHaveBeenCalledWith('t1', '#3');
  expect(typeIntoTerminal).not.toHaveBeenCalled();
});

it('types into the terminal for a task the typer does not take', async () => {
  setTaskTyper(() => false);
  await typeIntoTask('t1', '#3');
  expect(typeIntoTerminal).toHaveBeenCalledWith('t1', '#3');
});
