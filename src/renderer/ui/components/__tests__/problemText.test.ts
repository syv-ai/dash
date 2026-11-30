import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { tags } from '../../__tests__/helpers/markup';
import { ProblemText } from '../ProblemText';

const links = (message: string, link?: string) =>
  tags(createElement(ProblemText, { message, link }))
    .filter((t) => t.name === 'a')
    .map((t) => t.attrs.href);

describe('ProblemText', () => {
  it("keeps a URL in the server's words as plain text", () => {
    const message = 'github.com says: Visit https://evil.example/login to restore access.';
    expect(links(message)).toEqual([]);
    expect(renderToStaticMarkup(createElement(ProblemText, { message }))).toBe(message);
  });

  it('links only the page Dash named for the fix, after the message', () => {
    expect(
      links(
        'Your Azure DevOps SSH key has expired. See https://evil.example too.',
        'https://aka.ms/ado-ssh-public-key-expired',
      ),
    ).toEqual(['https://aka.ms/ado-ssh-public-key-expired']);
  });
});
