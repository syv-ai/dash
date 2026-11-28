import { describe, expect, it } from 'vitest';
import { installedUpdate } from '../telemetryEvent';

describe('installedUpdate', () => {
  it('reports a launch on another version than the last one', () => {
    expect(installedUpdate('0.25.0', '0.26.0')).toEqual({
      event: 'app_update_installed',
      properties: { from_version: '0.25.0', to_version: '0.26.0' },
    });
  });

  it('says nothing on a first launch or the same version', () => {
    expect(installedUpdate(undefined, '0.26.0')).toBeNull();
    expect(installedUpdate('0.26.0', '0.26.0')).toBeNull();
  });
});
