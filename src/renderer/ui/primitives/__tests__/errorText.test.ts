import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { tags } from '../../__tests__/helpers/markup';
import { ErrorText } from '../alert';

describe('ErrorText', () => {
  it('colours only its CircleAlert, leaving the words in the ink around them', () => {
    const all = tags(createElement(ErrorText, { children: 'Could not save' }));
    const red = all.filter((t) => t.classes.has('text-state-fail'));
    expect(red).toHaveLength(1);
    expect(red[0]?.name).toBe('svg');
    expect(red[0]?.attrs.class).toContain('lucide-circle-alert');
    expect(all.some((t) => [...t.classes].some((c) => /^text-(ink|xs|sm|base)/.test(c)))).toBe(
      false,
    );
  });
});
