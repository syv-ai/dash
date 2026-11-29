import { describe, expect, it } from 'vitest';
import { connectionNeededFor } from '../forgeConnection';

describe('connectionNeededFor', () => {
  it('offers to connect on NOT_CONFIGURED and to reconnect on UNAUTHORIZED, nothing else', () => {
    expect(connectionNeededFor('NOT_CONFIGURED')).toBe('not-configured');
    expect(connectionNeededFor('UNAUTHORIZED')).toBe('reconnect');
    expect(connectionNeededFor('UNKNOWN')).toBeNull();
    expect(connectionNeededFor(undefined)).toBeNull();
  });
});
