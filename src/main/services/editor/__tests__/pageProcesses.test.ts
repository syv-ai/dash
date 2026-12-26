import { expect, it } from 'vitest';
import { pageProcesses } from '../pageProcesses';

type Frame = {
  url: string;
  osProcessId: number;
  parent: Frame | null;
  isDestroyed: () => boolean;
};
const frame = (url: string, osProcessId: number, parent: Frame | null = null): Frame => ({
  url,
  osProcessId,
  parent,
  isDestroyed: () => false,
});
/** As Electron's once its process was ended: still in the tree, and throwing at every read. */
const destroyed: Frame = {
  get url(): string {
    throw new Error('Render frame was disposed before WebFrameMain could be accessed');
  },
  get osProcessId(): number {
    throw new Error('Render frame was disposed before WebFrameMain could be accessed');
  },
  parent: null,
  isDestroyed: () => true,
};
const window = frame('file:///app/index.html', 10);
const versionAt = (address: string) =>
  ({ 'dash-page://a/': 'a.html', 'dash-page://b/': 'b.html' })[address];
const read = (...framesInSubtree: Frame[]) => {
  const { pages, others } = pageProcesses(
    { framesInSubtree: [window, ...framesInSubtree] },
    versionAt,
  );
  return {
    pages: Object.fromEntries([...pages].map(([pid, shown]) => [pid, [...shown]])),
    others: [...others],
  };
};

it('names each page’s process, and a page’s own frames as that page’s', () => {
  const a = frame('dash-page://a/', 20, window);
  const inA = frame('about:srcdoc', 21, a);
  expect(read(a, inA, frame('about:blank', 21, inA), frame('dash-page://b/', 30, window))).toEqual({
    pages: { 20: ['a.html'], 21: ['a.html'], 30: ['b.html'] },
    others: [10],
  });
});

it('leaves out a process that holds anything else', () => {
  const preview = frame('about:srcdoc', 20, window);
  expect(read(frame('dash-page://a/', 20, window), preview)).toEqual({
    pages: {},
    others: [10, 20],
  });
  expect(read(frame('dash-page://a/', 10, window))).toEqual({ pages: {}, others: [10] });
});

it('reads past the frame of a page that was stopped', () => {
  expect(read(destroyed, frame('dash-page://a/', 20, window)).pages).toEqual({ 20: ['a.html'] });
});

it('leaves out a frame without a process, and watches a page no longer served', () => {
  const gone = frame('dash-page://gone/', 40, window);
  expect(read(frame('dash-page://a/', 0, window), gone).pages).toEqual({ 40: [] });
});
