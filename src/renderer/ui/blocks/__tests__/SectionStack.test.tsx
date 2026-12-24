// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DetailSection } from '../DetailList';
import { StackList } from '../SectionStack';

/* happy-dom lays nothing out: the headings' places are this test's, `held` px off where each rests. */
let held = 0;
const scrolled = vi.fn();

beforeEach(() => {
  held = 0;
  scrolled.mockClear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, this.classList.contains('stack-heading') ? held : 0, 100, 40);
  });
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(scrolled);
});
afterEach(() => vi.restoreAllMocks());

function Feedback({ initially }: { initially: boolean }) {
  const [open, setOpen] = useState(initially);
  return (
    <StackList count={1}>
      <DetailSection title="Feedback" collapsible stackIndex={0} open={open} onOpenChange={setOpen}>
        <p>Rows</p>
      </DetailSection>
    </StackList>
  );
}
const scrollBy = (container: HTMLElement, px: number) => {
  held = px;
  fireEvent.scroll(container.querySelector('[data-edges]')!);
};

it('a heading at its section folds it and says so; held at an edge, it goes to the section and says that', () => {
  const { container } = render(<Feedback initially />);
  const button = () => screen.getByRole('button');
  expect(button().textContent).toBe('Feedback');
  expect(button().getAttribute('aria-expanded')).toBe('true');

  scrollBy(container, 80);
  expect(button().textContent).toBe('Go to Feedback');
  expect(button().hasAttribute('aria-expanded')).toBe(false);
  fireEvent.click(button());
  expect(scrolled).toHaveBeenCalledTimes(1);

  scrollBy(container, 0);
  expect(button().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(button());
  expect(button().getAttribute('aria-expanded')).toBe('false');
  expect(scrolled).toHaveBeenCalledTimes(1);
});

it('a folded section gone to opens first, and is scrolled to once its fold is done', async () => {
  let unfolded!: () => void;
  const finished = new Promise<void>((done) => (unfolded = done));
  const animations = vi.fn(() => [{ finished }]);
  Object.assign(Element.prototype, { getAnimations: animations });
  try {
    const { container } = render(<Feedback initially={false} />);
    scrollBy(container, 80);
    fireEvent.click(screen.getByRole('button'));
    expect(container.querySelector('.collapse-grid > [data-state=open]')).not.toBeNull();
    await act(() => Promise.resolve());
    expect(scrolled).not.toHaveBeenCalled();
    unfolded();
    await vi.waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
  } finally {
    delete (Element.prototype as Partial<Element>).getAnimations;
  }
});
