import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';
import { statesSeen } from './helpers/statesSeen';

/* What main says of a task's dock, and what the person has its session do. */

const h = vi.hoisted(() => ({
  request: vi.fn((_channel: string, _arg?: unknown): Promise<unknown> => Promise.resolve()),
  confirm: vi.fn(() => Promise.resolve(true)),
  failure: vi.fn(),
  openLink: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/state/ui', () => ({ useUi: {} }));
vi.mock('@renderer/platform', () => ({
  request: h.request,
  confirm: h.confirm,
  openLink: h.openLink,
  toast: { failure: h.failure },
  track: vi.fn(),
}));

const { openCopied, switchNow, takeDock, useDocks } = await import('../dockStore');
const { draftOf, setDraft, useDrafts } = await import('../draftStore');

const compose = (draft = ''): Dock => ({
  kind: 'compose',
  busy: false,
  queued: false,
  mode: null,
  promptComing: false,
  pane: null,
  draft,
  pasted: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  useDocks.setState({}, true);
  useDrafts.setState({}, true);
});

describe('a message an interrupt gave back', () => {
  it('goes on in the box, once', () => {
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it');
    setDraft('t1', '');
    takeDock('t1', { ...compose('fix it'), mode: 'plan mode' } as Dock);
    expect(draftOf('t1')).toBe('');
  });

  it('goes before what is being written, once, though a prompt shows in between', () => {
    setDraft('t1', 'the next one');
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it\nthe next one');
    takeDock('t1', { kind: 'starting' });
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it\nthe next one');
  });

  it('is news again once the box was empty', () => {
    takeDock('t1', compose('fix it'));
    setDraft('t1', '');
    takeDock('t1', compose());
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it');
  });

  it('is in the box by the time the dock tells of it, each in one step', async () => {
    setDraft('t1', 'the next one');
    const boxes: string[] = [];
    const off = useDocks.subscribe(() => boxes.push(draftOf('t1')));
    const drafts = await statesSeen(useDrafts, () => takeDock('t1', compose('fix it')));
    off();
    expect(drafts).toHaveLength(1);
    expect(boxes).toEqual(['fix it\nthe next one']);
  });
});

it('typing changes nothing for what reads the dock', async () => {
  takeDock('t1', compose());
  expect(await statesSeen(useDocks, () => setDraft('t1', 'a'))).toEqual([]);
});

describe('restarting to switch now', () => {
  it('asks first, as it cuts the turn off', async () => {
    h.confirm.mockResolvedValueOnce(false);
    await switchNow('t1');
    expect(h.request).not.toHaveBeenCalled();
    // A key still being typed is no yes.
    expect(h.confirm).toHaveBeenCalledWith(expect.objectContaining({ focusCancel: true }));
  });

  it('attaches again after the restart, and not after one that failed', async () => {
    await switchNow('t1');
    expect(h.request.mock.calls.map(([channel]) => channel)).toEqual([
      'pty:restartSession',
      'conversation:reopen',
    ]);
    h.request.mockClear();
    h.request.mockRejectedValueOnce(new Error('no'));
    await switchNow('t1');
    expect(h.request).toHaveBeenCalledTimes(1);
  });
});

describe('a link Claude Code only copies', () => {
  const copies = {
    kind: 'option' as const,
    key: '2',
    label: 'Copy link',
    description: null,
    detail: null,
    selected: false,
    disabled: false,
    opens: false,
  };
  const panel = (copied?: string): Dock => ({
    kind: 'panel',
    rev: 4,
    outcome: null,
    panel: {
      fidelity: 'parsed',
      title: 'Artifacts',
      from: null,
      tabs: [],
      over: null,
      onTabs: false,
      isPrompt: false,
      input: { kind: 'number', min: 1, max: 2, several: false, typed: '' },
      items: [copies],
      copied,
      hints: [],
      announced: [],
      raw: [],
      cursor: null,
    },
  });
  /** Claude Code takes the pick, and its screen then says this. */
  const says = (copied?: string) =>
    h.request.mockImplementationOnce(() => {
      takeDock('t1', panel(copied));
      return Promise.resolve();
    });

  it('opens once Claude Code says it', async () => {
    takeDock('t1', panel());
    says('https://claude.ai/artifact/1');
    expect(await openCopied('t1', copies)).toBe(true);
    expect(h.request).toHaveBeenCalledWith('conversation:act', {
      taskId: 't1',
      rev: 4,
      action: { do: 'pick', keys: ['2'], label: 'Copy link' },
    });
    expect(h.openLink).toHaveBeenCalledExactlyOnceWith('https://claude.ai/artifact/1');
  });

  it('says so when Claude Code did not say it, or did not take the pick', async () => {
    takeDock('t1', panel());
    says();
    expect(await openCopied('t1', copies)).toBe(false);
    h.request.mockRejectedValueOnce(new Error('gone'));
    expect(await openCopied('t1', copies)).toBe(false);
    expect(h.failure).toHaveBeenCalledTimes(2);
    expect(h.openLink).not.toHaveBeenCalled();
  });
});
