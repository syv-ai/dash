import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { tags } from '../../__tests__/helpers/markup';
import { LinkedText } from '../LinkedText';

const linked = (text: string) => createElement(LinkedText, { text });

describe('LinkedText', () => {
  it('links each https URL, leaving the sentence around it as text', () => {
    const text =
      'Add a new one in Azure DevOps: https://aka.ms/ado-ssh-public-key-expired. Then try again.';
    expect(
      tags(linked(text))
        .filter((t) => t.name === 'a')
        .map((t) => t.attrs.href),
    ).toEqual(['https://aka.ms/ado-ssh-public-key-expired']);
    expect(renderToStaticMarkup(linked(text)).replace(/<[^>]+>/g, '')).toBe(text);
  });

  it('is plain text without a URL', () => {
    expect(renderToStaticMarkup(linked('Could not push'))).toBe('Could not push');
  });
});
