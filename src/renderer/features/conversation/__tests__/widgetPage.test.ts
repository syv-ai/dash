// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fieldsMessage,
  saidByWidget,
  widgetDocument,
  widgetTitle,
  type Fields,
} from '../widgetPage';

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
    '{"dash":"fields","fields":[["a",{}]]}',
    '{"dash":"fields","fields":"a"}',
  ])('takes nothing else: %s', (said) => expect(saidByWidget(said)).toBeNull());

  it('cuts a draft too long to read', () => {
    const said = saidByWidget(JSON.stringify({ dash: 'draft', text: 'x'.repeat(50_000) }));
    expect(said).toMatchObject({ text: 'x'.repeat(20_000) });
  });
});

describe('widgetDocument', () => {
  const look = { '--scheme': 'dark', '--ink': '#fff' };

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

describe('the page', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const FORM = `<input id="name"><input type="password" id="secret"><textarea></textarea><textarea></textarea>
<input type="checkbox" id="tick"><input type="radio" name="r" value="a" checked><input type="radio" name="r" value="b">
<select id="pick"><option>1</option><option>2</option></select>`;
  const all = <E extends HTMLElement>(selector: string) => [
    ...document.querySelectorAll<E>(selector),
  ];

  /** Runs the page's own side in this window; what it has said, and a way to tell it something. */
  function start() {
    vi.useFakeTimers();
    document.body.innerHTML = FORM;
    const said: { dash: string; fields?: Fields }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
      },
    );
    vi.stubGlobal(
      'Image',
      class {
        onload = () => {};
        set src(address: string) {
          said.push(JSON.parse(new URLSearchParams(address.split('?')[1]).get('said')!));
          this.onload();
        }
      },
    );
    const scripts = widgetDocument('', {}).matchAll(/<script>([^]*?)<\/script>/g);
    const [script] = [...scripts].map(([, code]) => code!).filter((code) => /dash/.test(code));
    new Function(script!)();
    const tell = (data: object) =>
      window.dispatchEvent(new MessageEvent('message', { source: window, data }));
    return { said, tell };
  }

  it('says what was filled in, and fills it in again as it starts anew', async () => {
    const { said } = start();
    const typed = (el: Element) => el.dispatchEvent(new Event('input', { bubbles: true }));
    const fill = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      el.value = value;
      typed(el);
    };
    fill(all<HTMLInputElement>('#name')[0]!, 'Ada');
    fill(all<HTMLInputElement>('#secret')[0]!, 'hush');
    fill(all<HTMLTextAreaElement>('textarea')[1]!, 'second');
    for (const box of [all<HTMLInputElement>('#tick')[0]!, all<HTMLInputElement>('[name=r]')[1]!]) {
      box.checked = true;
      typed(box);
    }
    const pick = all<HTMLSelectElement>('#pick')[0]!;
    pick.options[1]!.selected = true;
    typed(pick);
    await vi.runAllTimersAsync();
    expect(JSON.stringify(said)).not.toContain('hush');
    const { fields } = said.at(-1)!;

    const { tell } = start();
    const heard: string[] = [];
    document.body.addEventListener('change', (e) => heard.push((e.target as Element).id));
    tell(fieldsMessage(fields!));
    expect(all<HTMLInputElement>('#name')[0]!.value).toBe('Ada');
    expect(all<HTMLTextAreaElement>('textarea').map((el) => el.value)).toEqual(['', 'second']);
    expect(all<HTMLInputElement>('#tick')[0]!.checked).toBe(true);
    expect(all<HTMLInputElement>('[name=r]').map((el) => el.checked)).toEqual([false, true]);
    expect(all<HTMLSelectElement>('#pick')[0]!.selectedIndex).toBe(1);
    expect(heard).toContain('name');
  });
});
