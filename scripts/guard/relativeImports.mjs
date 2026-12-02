// Main reaches shared, its utils and a service package through the path
// aliases, never a relative path: a `../` that climbs into another module hides
// the crossing the layer table judges. Within one module, relative stays.
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import layers from './layers.cjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Longest first, so claude/update is its own package, not claude's.
const MODULES = [
  'src/shared/',
  'src/main/utils/',
  ...layers.LAYERS.filter((l) => l.name.startsWith('main-service:')).map((l) => l.path[0]),
].sort((a, b) => b.length - a.length);

const moduleOf = (rel) => MODULES.find((m) => rel === m.slice(0, -1) || rel.startsWith(m));

const aliasFor = (rel) =>
  rel.startsWith('src/shared/') ? `@shared/${rel.slice(11)}` : `@main/${rel.slice(9)}`;

/** @type {import('eslint').Rule.RuleModule} */
export const throughAliasRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      relative:
        '[alias] {{source}} reaches into {{module}} from outside it: import it as {{alias}}.',
    },
  },
  create(context) {
    const from = relative(ROOT, resolve(context.filename)).split(sep).join('/');
    if (!from.startsWith('src/main/')) return {};
    const own = moduleOf(from);
    const check = (node) => {
      const source = node?.value;
      if (typeof source !== 'string' || !source.startsWith('.')) return;
      const to = relative(ROOT, resolve(dirname(resolve(ROOT, from)), source))
        .split(sep)
        .join('/');
      const module = moduleOf(to);
      if (!module || module === own) return;
      context.report({
        node,
        messageId: 'relative',
        data: { source, module: module.slice(0, -1), alias: aliasFor(to) },
      });
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};
