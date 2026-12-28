// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { saidByWidget, widgetDocument, widgetTitle } from '../widgetPage';

describe('saidByWidget', () => {
  it('takes a height and a draft', () => {
    expect(saidByWidget('{"dash":"height","height":240}')).toEqual({ kind: 'height', height: 240 });
    expect(saidByWidget('{"dash":"draft","text":" Use 4 % "}')).toEqual({
      kind: 'draft',
      text: 'Use 4 %',
    });
  });

  it.each([
    'not json',
    'null',
    '"draft"',
    '{"dash":"height","height":"240"}',
    '{"dash":"height","height":-1}',
    '{"dash":"draft","text":"  "}',
    '{"dash":"draft","text":{}}',
    '{"dash":"send","text":"go"}',
  ])('takes nothing else: %s', (said) => expect(saidByWidget(said)).toBeNull());

  it('cuts a draft too long to read', () => {
    const said = saidByWidget(JSON.stringify({ dash: 'draft', text: 'x'.repeat(50_000) }));
    expect(said).toMatchObject({ text: 'x'.repeat(20_000) });
  });
});

describe('widgetDocument', () => {
  const look = { 'color-scheme': 'dark', '--ink': '#fff' };

  it('puts the look and the page’s own voice ahead of what Claude wrote, in standards mode', () => {
    const page = widgetDocument('<script>go()</script>', look);
    expect(page).toMatch(/^<!doctype html>/i);
    expect(page).toContain('--ink: #fff;');
    expect(page.indexOf('window.dash')).toBeLessThan(page.indexOf('go()'));
  });

  it('keeps the doctype of a whole page', () => {
    const page = widgetDocument('<!DOCTYPE html><html><body>hi</body></html>', look);
    expect(page.match(/<!doctype/gi)).toHaveLength(1);
  });
});

it('names a page by its title', () => {
  expect(widgetTitle('<title>\n Compound  interest </title>')).toBe('Compound interest');
  expect(widgetTitle('<p>hi</p>')).toBe('Widget');
});
