import { describe, it, expect } from 'vitest';
import { describeAdoFailure, isAdoAuthRefusal } from '../adoErrors';

const ctx = {
  organizationUrl: 'https://dev.azure.com/myorg',
  project: 'AI og DT',
  auth: 'pat' as const,
};

describe('describeAdoFailure', () => {
  it('reads 401 as a rejected PAT and says where to update it', () => {
    const msg = describeAdoFailure({ status: 401, body: '' }, ctx);
    expect(msg).toMatch(/Personal Access Token/);
    expect(msg).toMatch(/expired|revoked/);
    expect(msg).toMatch(/Project Settings/);
  });

  it('reads 203 (ADO serves its HTML sign-in page for a bad PAT) as a rejected PAT', () => {
    expect(describeAdoFailure({ status: 203, body: '<html>' }, ctx)).toMatch(/expired|revoked/);
  });

  it('reads an HTML answer on a 200 (sign-in redirect was followed) as a rejected PAT', () => {
    const msg = describeAdoFailure(
      { status: 200, body: '<!DOCTYPE html>', contentType: 'text/html; charset=utf-8' },
      ctx,
    );
    expect(msg).toMatch(/expired|revoked/);
  });

  it('reads 403 as a missing scope', () => {
    expect(describeAdoFailure({ status: 403, body: '' }, ctx)).toMatch(/Work Items/);
  });

  it('reads 404 as project/org not found and names both', () => {
    const msg = describeAdoFailure({ status: 404, body: '' }, ctx);
    expect(msg).toContain('"AI og DT"');
    expect(msg).toContain('https://dev.azure.com/myorg');
    expect(msg).toMatch(/Project Settings/);
    expect(msg).not.toMatch(/ADO API 404/);
  });

  it('reads a timeout as the service not responding', () => {
    const err = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(describeAdoFailure({ error: err }, ctx)).toMatch(/didn't respond/);
  });

  it('reads a fetch failure as a network problem', () => {
    expect(describeAdoFailure({ error: new TypeError('fetch failed') }, ctx)).toMatch(
      /Couldn't reach Azure DevOps/,
    );
  });

  it('keeps the status and a short body excerpt for anything else', () => {
    const msg = describeAdoFailure({ status: 500, body: 'x'.repeat(500) }, ctx);
    expect(msg).toContain('HTTP 500');
    expect(msg.length).toBeLessThan(300);
  });

  it('pulls the message out of an ADO JSON error body', () => {
    const body = JSON.stringify({
      message: 'TF51005: The query references a field that does not exist.',
    });
    expect(describeAdoFailure({ status: 400, body }, ctx)).toContain('TF51005');
  });

  it("says one line of a longer body, and none of a page's HTML", () => {
    const failed = (body: string) => describeAdoFailure({ status: 500, body }, ctx);
    expect(
      failed(
        JSON.stringify({ message: 'TF400898: An Internal Error Occurred.\r\nActivity Id: 1' }),
      ),
    ).toBe('Azure DevOps request failed (HTTP 500): TF400898: An Internal Error Occurred.');
    expect(failed(JSON.stringify({ message: '\nThe build is locked.\nError details: none' }))).toBe(
      'Azure DevOps request failed (HTTP 500): The build is locked.',
    );
    expect(failed('{"count":0}')).toBe('Azure DevOps request failed (HTTP 500).');
    expect(failed('Service unavailable\nRef A: 1')).toBe(
      'Azure DevOps request failed (HTTP 500): Service unavailable',
    );
    expect(failed('\n<!DOCTYPE html>\n<html><body>Oops</body></html>')).toBe(
      'Azure DevOps request failed (HTTP 500).',
    );
  });

  it('never echoes a PAT that appears in the body', () => {
    const msg = describeAdoFailure(
      { status: 500, body: 'token=secretpat123' },
      {
        ...ctx,
        secret: 'secretpat123',
      },
    );
    expect(msg).not.toContain('secretpat123');
  });
});

describe('isAdoAuthRefusal', () => {
  it('is a 401, a 403, a 203 or an HTML sign-in page', () => {
    for (const status of [401, 403, 203]) expect(isAdoAuthRefusal({ status })).toBe(true);
    expect(isAdoAuthRefusal({ status: 200, contentType: 'text/html; charset=utf-8' })).toBe(true);
  });

  it('is not a 5xx, a 404 or JSON', () => {
    for (const status of [500, 503, 404]) expect(isAdoAuthRefusal({ status })).toBe(false);
    expect(isAdoAuthRefusal({ status: 200, contentType: 'application/json' })).toBe(false);
    expect(isAdoAuthRefusal({})).toBe(false);
  });
});
