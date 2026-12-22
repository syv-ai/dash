// A test file that calls vi.resetModules() re-imports its module under test
// inside a test or a hook, where the first import also transforms the module's
// whole graph: past the timeout on a loaded machine, and a timed-out setup runs
// on into the next test. A static import of the same module moves the transform
// to collection, which has no timeout.
//
// It asks for one static import among the modules the file re-imports (among the
// relative ones, if any: those are the module under test), not for each: the one
// under test reaches the others. Whether it does is not checked.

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
      cold: "[warm-reimport] {{source}} is first transformed inside a test, against its timeout: also import the module under test statically (import '{{source}}';), so collection transforms it.",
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
        const node = candidates[0];
        context.report({ node, messageId: 'cold', data: { source: node.value } });
      },
    };
  },
};
