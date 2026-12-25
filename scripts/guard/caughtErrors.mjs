// A handler that drops the error of a wide block hides a fault in Dash behind
// the failure it was written for, so it hands the error to `caught`
// (src/shared/caught.ts), which tells the two apart. `where` is sent with a
// report and nothing else of the call is, so it is a name written in the code.

/** Whether anything in the handler reads what it caught. */
const readsError = (sourceCode, handler) =>
  sourceCode
    .getDeclaredVariables(handler)
    .some(
      ({ defs, references }) =>
        defs.some(({ type }) => type === 'CatchClause' || type === 'Parameter') &&
        references.some((reference) => reference.isRead()),
    );

const isFunction = (node) =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';

/** A name `where` may be: what the report's `source` takes (exceptionReport.ts). */
const NAME = /^[a-z]\w*(?:\.\w+)*$/i;

/** eslint: a handler reads its error, but where its `try` is one statement, a
 *  probe whose failure is its answer; and `caught` names its place in a literal. */
export const caughtErrorsRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      dropped:
        "[caught-errors] This drops its error, a bug's among them: pass it to caught('module.what', error) from @shared/caught, which stays quiet for an expected one. Only a catch around a single statement may drop it.",
      where:
        "[caught-errors] The first argument of caught() is sent with the report: a string literal ('module.what'). An id or a path goes in the note, which stays local.",
    },
  },
  create({ report, sourceCode }) {
    const check = (handler) => {
      if (!readsError(sourceCode, handler)) report({ node: handler, messageId: 'dropped' });
    };
    return {
      CatchClause(node) {
        if (node.parent.block.body.length > 1) check(node);
      },
      CallExpression({ callee, arguments: [first] }) {
        if (callee.type === 'MemberExpression' && callee.property.name === 'catch') {
          if (isFunction(first)) check(first);
        } else if (callee.type === 'Identifier' && callee.name === 'caught') {
          if (typeof first?.value !== 'string' || !NAME.test(first.value))
            report({ node: first ?? callee, messageId: 'where' });
        }
      },
    };
  },
};
