import { describe, expect, it } from 'vitest';
import { connectionNeededFor } from '../forgeConnection';

describe('connectionNeededFor', () => {
  it('offers each forge fix by its code, nothing for any other', () => {
    expect(connectionNeededFor('NOT_CONFIGURED')).toBe('not-configured');
    expect(connectionNeededFor('UNAUTHORIZED')).toBe('reconnect');
    expect(connectionNeededFor('GH_SIGNED_OUT')).toBe('gh-signed-out');
    expect(connectionNeededFor('GH_MISSING')).toBe('gh-missing');
    expect(connectionNeededFor('AZ_SIGNED_OUT')).toBe('az-signed-out');
    expect(connectionNeededFor('AZ_MISSING')).toBe('az-missing');
    expect(connectionNeededFor('UNKNOWN')).toBeNull();
    expect(connectionNeededFor(undefined)).toBeNull();
  });
});
