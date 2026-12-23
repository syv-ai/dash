// A test file that calls vi.resetModules() re-imports its module under test
// inside a test or a hook, where the first import also transforms the module's
// whole graph: past the timeout on a loaded machine, and a timed-out setup runs
// on into the next test. A static import of the same module moves the transform
// to collection, which has no timeout.
//
// The rule can't see the import graph, so any static import among the modules the
// file re-imports satisfies it (among the relative ones, if there are any), an
// unrelated one included: a file that imports @renderer/platform for a helper and
// re-imports only aliased modules passes with the module under test still cold.
// Which import reaches the others is the author's to know; the message asks for it.

const PROJECT_MODULE = /^(?:\.|@(?:main|renderer|shared)(?:\/|$))/;

/** Whether an import declaration is erased: `import type`, or only `type` names. */
const isTypeOnly = (node) =>
  node.importKind === 'type' ||
  (node.specifiers.length > 0 && node.specifiers.every((s) => s.importKind === 'type'));

/** @type {import('eslint').Rule.RuleModule} */
export const warmReimportsRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      cold: '[warm-reimport] vi.resetModules() makes this file re-import its modules inside a test, where the first import transforms their whole graph against the timeout. Add a static side-effect import of the module under test, the one that reaches the others, so collection transforms it. Re-imported here: {{candidates}}.',
    },
  },
  create(context) {
    const imported = new Set();
    const reimported = [];
    let resets = false;
    // A vi.doMock isn't hoisted: a static import would load the real module first.
    let mocksLate = false;
    return {
      ImportDeclaration(node) {
        if (!isTypeOnly(node)) imported.add(node.source.value);
      },
      ImportExpression({ source }) {
        if (typeof source.value === 'string' && PROJECT_MODULE.test(source.value)) {
          reimported.push(source);
        }
      },
      "CallExpression[callee.object.name='vi'][callee.property.name='resetModules']"() {
        resets = true;
      },
      "CallExpression[callee.object.name='vi'][callee.property.name='doMock']"() {
        mocksLate = true;
      },
      'Program:exit'() {
        if (!resets || mocksLate) return;
        const relative = reimported.filter((s) => s.value.startsWith('.'));
        const candidates = relative.length ? relative : reimported;
        if (!candidates.length || candidates.some((s) => imported.has(s.value))) return;
        context.report({
          node: candidates[0],
          messageId: 'cold',
          data: { candidates: [...new Set(candidates.map((s) => s.value))].join(', ') },
        });
      },
    };
  },
};
