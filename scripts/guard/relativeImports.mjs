// Main reaches another module (shared, utils, a service package, db, lsp,
// control…) through the path aliases, never a relative path: a `../` that
// climbs into another module hides the crossing the layer table judges.
// Within one module, relative stays.
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import layers from './layers.cjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Main's boot files that load before entry.ts installs the aliases: an alias
 * there fails to resolve and Dash never starts, so they stay relative.
 */
export const PRE_ALIAS_BOOT_FILES = [
  'src/main/entry.ts',
  'src/main/aliasResolve.ts',
  'src/main/userDataDir.ts',
  'src/main/utils/realData.ts',
];

// Every layer that is one folder, longest first, so claude/update is its own
// package, not claude's.
const MODULES = layers.LAYERS.filter(
  (l) => l.path.length === 1 && /^src\/(shared|main\/.+)\/$/.test(l.path[0]),
)
  .map((l) => l.path[0])
  .sort((a, b) => b.length - a.length);

const moduleOf = (rel) => MODULES.find((m) => rel === m.slice(0, -1) || rel.startsWith(m));

const aliasFor = (rel) => {
  const path = rel.replace(/\/index(\.[cm]?[jt]s)?$/, '');
  return path.startsWith('src/shared/') ? `@shared/${path.slice(11)}` : `@main/${path.slice(9)}`;
};

// vi's calls that take a module path, which must name the module as its import does.
const VI_MODULE_CALLS = new Set([
  'mock',
  'doMock',
  'unmock',
  'doUnmock',
  'importActual',
  'importMock',
]);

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
      CallExpression: (node) => {
        const { callee } = node;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'vi' &&
          callee.property.type === 'Identifier' &&
          VI_MODULE_CALLS.has(callee.property.name)
        ) {
          check(node.arguments[0]);
        }
      },
    };
  },
};
