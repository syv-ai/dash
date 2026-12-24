// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityState } from '@shared/activity';
import type { DetachedInfo } from '../engine/sessionRuns';

/* The card over an agent pane that shows no session. */

const h = vi.hoisted(() => ({ detached: null as DetachedInfo | null }));
vi.mock('../engine/SessionRegistry', () => ({ sessionRegistry: { get: () => undefined } }));
vi.mock('../engine/useXtermHost', () => ({
  useAgentPaneHost: () => ({
    restarting: false,
    detached: h.detached,
    searchAddon: null,
    showSearch: false,
    setShowSearch: () => {},
  }),
}));
vi.mock('../TerminalResizeVeil', () => ({ TerminalResizeVeil: () => null }));

const { TerminalPane } = await import('../TerminalPane');
const { useRuntime } = await import('@renderer/state/runtime');

const inState = (state?: ActivityState) =>
  useRuntime.setState({ taskActivity: state ? { t1: { state } } : {} });
const show = (detached: DetachedInfo) => {
  h.detached = detached;
  render(<TerminalPane id="t1" cwd="/w" />);
};
beforeEach(() => inState());

describe("a detached pane's card", () => {
  it('says a refused restart left the session stopped, and why', () => {
    inState('stopped');
    show({ exitCode: 0, failure: 'No space left on device' });
    expect(screen.getByText('The session is stopped')).toBeTruthy();
    expect(screen.getByText(/No space left on device/)).toBeTruthy();
    expect(screen.queryByText(/keeps running/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Re-attach' })).toBeTruthy();
  });

  it('says so of a start that failed and left no session', () => {
    show({ exitCode: 0, failure: 'No space left on device' });
    expect(screen.getByText('The session is stopped')).toBeTruthy();
  });

  it('says a session main still restarts is restarting, not stopped', () => {
    inState('stopped');
    show({ exitCode: 0, pending: true });
    expect(screen.getByText('The session is still restarting')).toBeTruthy();
    expect(screen.queryByText('The session is stopped')).toBeNull();
  });

  it('says the session keeps running until it is known to have stopped', () => {
    inState('idle');
    show({ exitCode: 0 });
    expect(screen.getByText(/keeps running/)).toBeTruthy();
    act(() => inState('stopped'));
    expect(screen.queryByText(/keeps running/)).toBeNull();
  });

  it('says a session started outside Dash, whose state it has not, keeps running', () => {
    show({ exitCode: 0 });
    expect(screen.getByText(/keeps running/)).toBeTruthy();
  });
});
