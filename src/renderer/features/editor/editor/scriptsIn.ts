/*
 * Whether an HTML page has scripts to run, as the browser reads it. What it
 * misses only shows without its scripts and without a word; nothing here
 * decides what runs (`htmlScripts`).
 */

/**
 * What every page with scripts holds somewhere in its text: spares the rest a
 * parse at each key. A `javascript:` may have tabs and newlines in it, or hide
 * in character references, as a whole script does inside a `srcdoc`.
 */
const MAYBE_SCRIPTS =
  /<script|\bon[a-z]+\s*=|srcdoc|&(?:#|tab;|newline;|colon;)|j[\t\n\r]*a[\t\n\r]*v[\t\n\r]*a[\t\n\r]*s[\t\n\r]*c[\t\n\r]*r[\t\n\r]*i[\t\n\r]*p[\t\n\r]*t[\t\n\r]*:/i;

/** The types a browser runs; any other `type` makes the script data (JSON, a template, an import map). */
const RUNS =
  /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;

const isScript = (el: Element) =>
  el.localName === 'script' && RUNS.test((el.getAttribute('type') ?? '').trim());

/** An attribute that runs something: a handler, or an address the URL parser reads as `javascript:`. */
const runs = ({ name, value }: Attr) =>
  /^on/i.test(name) || (URL.canParse(value) && new URL(value).protocol === 'javascript:');

/** Every element the browser makes of `root`, those in a declarative shadow root too, which a parsed document leaves in its template. */
function* elements(root: ParentNode): Generator<Element> {
  for (const el of root.querySelectorAll('*')) {
    yield el;
    if (el.localName === 'template' && el.hasAttribute('shadowrootmode')) {
      yield* elements((el as HTMLTemplateElement).content);
    }
  }
}

/** Whether the page `html` makes has scripts to run: a script element, a handler or a `javascript:`
 *  link, its own or in a `srcdoc` frame. */
export function hasScripts(html: string): boolean {
  if (!MAYBE_SCRIPTS.test(html)) return false;
  // A parsed document runs nothing and loads nothing.
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const el of elements(page)) {
    if (isScript(el) || [...el.attributes].some(runs)) return true;
    const inner = el.localName === 'iframe' ? el.getAttribute('srcdoc') : null;
    if (inner !== null && hasScripts(inner)) return true;
  }
  return false;
}
