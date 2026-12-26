import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionNeeded } from '@shared/pr';

/*
 * The view as static markup, for what it says while its forge needs the
 * person first; that the offer acts is checked over CDP (scripts/smoke).
 */

const listing = vi.hoisted(() => ({ unreachable: 'gh-signed-out' as ConnectionNeeded }));
// Server rendering has no external-store snapshot: the listing as the test sets it.
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  // The filter row, folded, asks for nothing (a null key).
  useResource: (_resource: unknown, key: unknown) =>
    key === null
      ? { status: 'idle', data: undefined }
      : { status: 'ready', data: { unreachable: listing.unreachable } },
  useSearch: () => ({ busy: false, data: undefined, error: undefined, placeholder: false }),
}));
vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: vi.fn() }));
// The offer reads stores server rendering can't, and its words are its own
// (connectForge.test.ts): here it shows what it was given to name.
vi.mock('@renderer/features/review/views', () => ({
  connectForgeWhy: (_unreachable: string, listed: string) => `why for ${listed}`,
  ConnectForgeAction: ({ listed }: { listed: string }) => `offer for ${listed}`,
}));

const { IssuesView } = await import('../IssuesView');

const view = (kind: 'issues' | 'workItems', unreachable: ConnectionNeeded) => {
  listing.unreachable = unreachable;
  return renderToStaticMarkup(
    createElement(IssuesView, {
      task: { id: 't1', projectId: 'p1', linkedItems: null },
      kind,
      query: '',
      onQuery: () => {},
    }),
  );
};

describe('IssuesView, signed out', () => {
  it("says what the forge can't show in the forge's own words", () => {
    const github = view('issues', 'gh-signed-out');
    expect(github).toContain('why for issues');
    expect(github).toContain('offer for issues');
    expect(github).toContain('No issues to list');
    const ado = view('workItems', 'az-signed-out');
    expect(ado).toContain('why for work items');
    expect(ado).toContain('offer for work items');
    expect(ado).toContain('No work items to list');
  });
});
