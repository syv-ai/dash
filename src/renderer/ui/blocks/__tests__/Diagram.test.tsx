// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipboardWriteProvider } from '../CopyButton';
import { Markdown } from '../Markdown';

/* A Mermaid block in Markdown: its picture, or its text and why. */

const room = vi.hoisted(() => ({ width: 600 }));
vi.mock('@renderer/ui/hooks', async (original) => ({
  ...(await original<typeof import('@renderer/ui/hooks')>()),
  useMeasure: () => [() => {}, { width: room.width, height: 100 }],
}));

const show = async (source: string, isGrowing = false) => {
  await act(async () => {
    render(
      <ClipboardWriteProvider value={() => {}}>
        <Markdown text={`\`\`\`mermaid\n${source}\n\`\`\``} isGrowing={isGrowing} />
      </ClipboardWriteProvider>,
    );
  });
};
const picture = () => screen.queryByRole<HTMLImageElement>('img', { name: /^Diagram/ });
const FLOW = 'flowchart LR\n  A[Start] --> B[End]';
const WIDE = `flowchart LR\n  ${Array.from({ length: 12 }, (_, i) => `N${i}[Step ${i}]`).join(' --> ')}`;

afterEach(() => {
  cleanup();
  room.width = 600;
});

describe('a Mermaid block', () => {
  it('is drawn', async () => {
    await show(FLOW);
    await vi.waitFor(() => expect(picture()).toBeTruthy());
    expect(decodeURIComponent(picture()!.src)).toContain('Start');
  });

  it('stays text while it is written', async () => {
    await show(FLOW, true);
    expect(picture()).toBeNull();
    screen.getByText(/A\[Start\]/);
  });

  it('stays text with the reason where it has a mistake', async () => {
    await show('flowchart LR\n  A -->');
    await screen.findByText(/^Not drawn\. Line 2: /);
    screen.getByText(/A -->/);
  });

  it('says how much room it needs where it would be too small to read, and opens large', async () => {
    room.width = 300;
    await show(WIDE);
    await screen.findByText(/^The diagram needs \d{3,4} px across, and there are 300\./);
    expect(picture()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open it large' }));
    expect(screen.getByRole('dialog').contains(picture())).toBe(true);
  });
});
