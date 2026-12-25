// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useRuntime } from '@renderer/state/runtime';
import { UsageSection } from '../UsageSection';

it("holds the second line's place while the session's window is not known", () => {
  const usage = { used: 50_000, total: 1_000_000, percentage: 5 };
  const secondLine = (window?: number) => {
    useRuntime.setState({ contextUsage: { t1: { ...usage, window } } });
    const { unmount } = render(<UsageSection taskId="t1" />);
    const text = screen.getAllByText('Session')[0]!.nextElementSibling?.textContent;
    unmount();
    return text;
  };
  expect(secondLine(1_000_000)).toBe('vs 1M');
  // Not nothing: an empty line has no height.
  expect(secondLine()).toBe('\u00a0');
});
