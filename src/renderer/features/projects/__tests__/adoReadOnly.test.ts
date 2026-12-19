import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* A dev run on the installed app's data (`--real-data`) can't change its
 * connections, so the form offers no save and says where to change them. */

vi.mock('@renderer/features/review', () => ({ forgeConnectionChanged: vi.fn() }));
// Server rendering has no external-store snapshot: read the resource as it stands.
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  useResource: <K, T>(resource: { get: (key: K) => T }, key: K) => resource.get(key),
}));

const { adoConfig, adoConnectionsWritable } = await import('../vcs/ado/adoConfig');
const { AdoConnectionForm } = await import('../vcs/ado/AdoConnectionForm');

const form = () =>
  renderToStaticMarkup(React.createElement(AdoConnectionForm, { projectId: 'p1' }));

beforeEach(() => {
  vi.stubGlobal('window', { electronAPI: makeElectronApiMock() });
  adoConfig.set('p1', {
    organizationUrl: 'https://dev.azure.com/a',
    project: 'pa',
    tokenKept: 'unreadable',
  });
});

describe("the project's Azure DevOps form", () => {
  it("on the installed app's data, sends the person to the installed Dash and offers no save", () => {
    adoConnectionsWritable.set('app', false);
    const html = form();
    expect(html).toContain('reconnect in the installed Dash');
    expect(html).not.toContain('Save');
    expect(html).not.toContain('Enter it again');
  });

  it('shows nothing editable until main answers, and reads a failed answer as no', async () => {
    adoConnectionsWritable.clear();
    expect(form()).toBe('');
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        'ado:connectionsWritable': vi.fn(() => Promise.reject(new Error('down'))),
      } as never),
    });
    await adoConnectionsWritable.ensure('app').catch(() => {});
    expect(adoConnectionsWritable.get('app').status).toBe('error');
    const html = form();
    expect(html).toContain('reconnect in the installed Dash');
    expect(html).not.toContain('Save');
  });

  it('elsewhere, asks for the token again', () => {
    adoConnectionsWritable.set('app', true);
    const html = form();
    expect(html).toContain('Enter it again');
    expect(html).toContain('Save');
  });
});
