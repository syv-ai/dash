// node docs/design-deck/validate.mjs <section.json> — checks a Section ({section, cards}) against the deck page's own LIMITS and validate().
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(here, 'deck.html'), 'utf8');
const start = page.indexOf('const LIMITS = {');
const fnStart = page.indexOf('function validate(deck)', start);
let depth = 0,
  i = page.indexOf('{', fnStart),
  end = -1;
for (; i < page.length; i++) {
  if (page[i] === '{') depth++;
  else if (page[i] === '}' && --depth === 0) {
    end = i + 1;
    break;
  }
}
const src = page.slice(start, end) + '\nreturn { LIMITS, validate };';
const { validate } = new Function(src)();
const section = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = validate([section]);
const extra = [];
const OBJ = 60;
for (const c of section.cards) {
  if (c.objections !== undefined) {
    if (!Array.isArray(c.objections) || c.objections.length !== 3)
      extra.push(`${c.id}: objections must be exactly 3`);
    else
      c.objections.forEach((o, k) => {
        if (String(o).length > OBJ)
          extra.push(`${c.id}: objection ${k + 1} is ${String(o).length} chars (max ${OBJ})`);
      });
  }
}
const all = [...out, ...extra];
process.stdout.write(
  (all.length
    ? all.join('\n')
    : `ok: ${section.cards.length} cards, ${section.cards.reduce((n, c) => n + 1 + (c.pages?.length ?? 0), 0)} pages`) +
    '\n',
);
process.exit(all.length ? 1 : 0);
