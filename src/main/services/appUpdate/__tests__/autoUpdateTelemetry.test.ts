import { describe, expect, it } from 'vitest';
import type { AutoUpdateState, AutoUpdateStatus } from '@shared/autoUpdate';
import { initialStatus } from '../autoUpdateState';
import { UpdateTelemetry, updateErrorCode } from '../autoUpdateTelemetry';

const status = (
  state: AutoUpdateState,
  version: string | null = null,
  checkStartedAt: number | null = null,
): AutoUpdateStatus => ({
  ...initialStatus(true),
  state,
  newest: version ? { version, includes: [] } : null,
  checkStartedAt,
});

describe('UpdateTelemetry', () => {
  it('reports an available and a downloaded update once per version, with both versions', () => {
    const t = new UpdateTelemetry('0.25.0');
    const versions = { from_version: '0.25.0', to_version: '0.26.0' };
    expect(t.available('0.26.0')).toEqual({ event: 'app_update_available', properties: versions });
    expect(t.available('0.26.0')).toBeNull();
    expect(t.downloaded('0.26.0')).toEqual({
      event: 'app_update_downloaded',
      properties: versions,
    });
    expect(t.downloaded('0.26.0')).toBeNull();
    expect(t.available('0.26.1')?.properties.to_version).toBe('0.26.1');
  });

  it('reports a failure by stage and code, once per pair', () => {
    const t = new UpdateTelemetry('0.25.0');
    const offline = Object.assign(new Error('net::ERR_INTERNET_DISCONNECTED'), {
      code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
    });
    expect(t.failed(status('checking'), offline)).toEqual({
      event: 'app_update_failed',
      properties: {
        stage: 'check',
        error_code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
        from_version: '0.25.0',
      },
    });
    expect(t.failed(status('checking'), offline)).toBeNull();
    expect(t.failed(status('downloading', '0.26.0'), new Error('x'))).toEqual({
      event: 'app_update_failed',
      properties: {
        stage: 'download',
        error_code: 'unknown',
        from_version: '0.25.0',
        to_version: '0.26.0',
      },
    });
    expect(t.failed(status('ready', '0.26.0'), new Error('x'))?.properties.stage).toBe('install');
    expect(t.failed(status('idle'), new Error('x'))?.properties.stage).toBe('check');
  });

  it('counts a check that fails while an update is ready as a check', () => {
    const t = new UpdateTelemetry('0.25.0');
    expect(t.failed(status('ready', '0.26.0', 1), new Error('x'))?.properties.stage).toBe('check');
  });
});

describe('updateErrorCode', () => {
  it('keeps an identifier-shaped code and drops anything else', () => {
    expect(updateErrorCode({ code: 'ENOTFOUND' })).toBe('ENOTFOUND');
    expect(updateErrorCode({ code: '/Users/me/Library/x' })).toBe('unknown');
    expect(updateErrorCode({ code: 'HTTP_ERROR_404' })).toBe('HTTP_ERROR_404');
    expect(updateErrorCode({ code: 'feature-acme-login' })).toBe('unknown');
    expect(updateErrorCode({ code: 42 })).toBe('unknown');
    expect(updateErrorCode('boom')).toBe('unknown');
  });

  it("names Chromium's network error from the message, and nothing else of it", () => {
    expect(updateErrorCode(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe(
      'net::ERR_INTERNET_DISCONNECTED',
    );
    expect(updateErrorCode(new Error('at /Users/me/x: net::ERR_NAME_NOT_RESOLVED'))).toBe(
      'net::ERR_NAME_NOT_RESOLVED',
    );
    expect(updateErrorCode(new Error('Cannot parse releases feed'))).toBe('unknown');
  });
});
