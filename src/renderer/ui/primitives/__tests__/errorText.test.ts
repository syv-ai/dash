import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { tags, wrapping } from '../../__tests__/helpers/markup';
import { CautionText, ErrorText } from '../alert';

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

  it('keeps the line breaks of what it says, its lines starting beside the mark, as a caution does', () => {
    for (const Text of [ErrorText, CautionText]) {
      const element = createElement(Text, { children: 'error: one\nfatal: two' });
      const { classes } = wrapping(element, 'error: one\nfatal: two');
      expect(classes).toContain('whitespace-pre-line');
      expect(classes).toContain('text-left');
    }
  });
});
