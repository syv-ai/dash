import { expect, it } from 'vitest';
import { withTurns } from '../chatTurns';

const turn = (question: string, answer: string | null = null) => ({ question, answer });

it('keeps the turns the screen has dropped', () => {
  let turns = withTurns([], [turn('one')]);
  turns = withTurns(turns, [turn('one', '1')]);
  turns = withTurns(turns, [turn('one', '1'), turn('two')]);
  turns = withTurns(turns, [turn('two', '2')]);
  expect(turns).toEqual([turn('one', '1'), turn('two', '2')]);
});

it('tells a question asked twice from the first time it was', () => {
  let turns = withTurns([turn('one', '1')], [turn('one', '1'), turn('one')]);
  turns = withTurns(turns, [turn('one', 'still 1')]);
  expect(turns).toEqual([turn('one', '1'), turn('one', 'still 1')]);
});
