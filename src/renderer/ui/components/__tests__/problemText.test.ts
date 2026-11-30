import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FixPage } from '@renderer/lib';
import { tags } from '../../__tests__/helpers/markup';
import { ProblemText } from '../ProblemText';

const hrefs = (element: ReturnType<typeof createElement>) =>
  tags(element)
    .filter((t) => t.name === 'a')
    .map((t) => t.attrs.href);

const problem = (message: string, link?: FixPage) => createElement(ProblemText, { message, link });

describe('ProblemText', () => {
  it("keeps a URL in the server's words as plain text", () => {
    const message = 'github.com says: Visit https://evil.example/login to restore access.';
    expect(hrefs(problem(message))).toEqual([]);
    expect(renderToStaticMarkup(problem(message))).toBe(message);
  });

  it('links only the page Dash named for the fix, after the message', () => {
    expect(
      hrefs(
        problem(
          'Your Azure DevOps SSH key has expired. See https://evil.example too.',
          'https://aka.ms/ado-ssh-public-key-expired',
        ),
      ),
    ).toEqual(['https://aka.ms/ado-ssh-public-key-expired']);
  });

  it('takes no URL but a fix page, and draws none that slips past the type', () => {
    // @ts-expect-error An arbitrary URL is not a `FixPage`.
    const element = createElement(ProblemText, { message: 'x', link: 'https://evil.example' });
    expect(hrefs(element)).toEqual([]);
  });
});
