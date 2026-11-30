import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { root } from '@renderer/ui/__tests__/helpers/markup';
import { Badge } from '../badge';

describe('Badge', () => {
  it('merged is the PR-merged tint', () => {
    const merged = root(React.createElement(Badge, { tone: 'merged' }, 'Reviewer')).classes;
    expect(merged).toContain('bg-pr-merged/12');
    expect(merged).toContain('text-pr-merged');
  });
});
