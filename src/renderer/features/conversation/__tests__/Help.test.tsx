// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { Help } from '../Help';
import { openOwnPage, useHelp } from '../ownPages';

const isShown = () => useHelp.getState().shownIn.has('t1');

beforeEach(() => {
  useHelp.setState({ shownIn: new Set() });
  openOwnPage('t1', '/help');
});

it('shows in the task that asked, until Close or Escape', () => {
  expect([...useHelp.getState().shownIn]).toEqual(['t1']);
  render(<Help taskId="t1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(isShown()).toBe(false);

  openOwnPage('t1', '/help');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' });
  expect(isShown()).toBe(false);
});

it('leaves a message that only starts like one to Claude', () => {
  useHelp.setState({ shownIn: new Set() });
  expect(openOwnPage('t1', '/help me with this')).toBe(false);
  expect(isShown()).toBe(false);
});
