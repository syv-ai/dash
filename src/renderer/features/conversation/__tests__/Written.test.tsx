// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Written } from '../Written';

const pieces = (el: Element) => [...el.querySelectorAll('span')].map((piece) => piece.textContent);

it('brings in each piece as it is added, and leaves those before it alone', () => {
  const { container, rerender } = render(<Written text="One" isGrowing />);
  rerender(<Written text="One two" isGrowing />);
  const [, second] = container.querySelectorAll('span');
  rerender(<Written text="One two three" isGrowing />);
  expect(pieces(container)).toEqual(['One', ' two', ' three']);
  expect(container.querySelectorAll('span')[1]).toBe(second);
  // Whole now: what still fades in goes on doing so.
  rerender(<Written text="One two three" isGrowing={false} />);
  expect(container.querySelectorAll('span')[1]).toBe(second);
});

it('holds a long reply in a few pieces', () => {
  const { container, rerender } = render(<Written text="" isGrowing />);
  for (let i = 1; i <= 200; i++) rerender(<Written text={'a '.repeat(i)} isGrowing />);
  expect(container.textContent).toBe('a '.repeat(200));
  expect(pieces(container).length).toBeLessThan(20);
});

it('is plain text where it was whole from the start, or was read as something else', () => {
  const { container, rerender } = render(<Written text="Whole" isGrowing={false} />);
  expect(pieces(container)).toEqual([]);
  rerender(<Written text="Who" isGrowing />);
  expect(container.innerHTML).toBe('Who');
});
