// A handler that drops the error of a wide block hides a fault in Dash behind
// the failure it was written for, so it hands the error to `caught`
// (src/shared/caught.ts), which tells the two apart. `where` is sent with a
// report and nothing else of the call is, so it is a name written in the code.

/** Whether a reference only prints the error (`console.info('x failed', err)`) or voids it. */
function isIdle({ identifier }) {
  let node = identifier.parent;
  if (node.type === 'UnaryExpression' && node.operator === 'void') return true;
  while (!/Statement$|Function|Declarator$/.test(node.type)) {
    if (node.type === 'CallExpression' && node.callee.object?.name === 'console') return true;
    node = node.parent;
  }
  return false;
}

/** The references that read what a handler caught. */
const errorReads = (sourceCode, handler) =>
  sourceCode
    .getDeclaredVariables(handler)
    .filter(({ defs }) => defs.some(({ type }) => type === 'CatchClause' || type === 'Parameter'))
    .flatMap(({ references }) => references.filter((reference) => reference.isRead()));

const isFunction = (node) =>
  /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node?.type);

/** The function `identifier` names in its file, if it is one. */
function functionNamed(sourceCode, identifier) {
  let scope = sourceCode.getScope(identifier);
  while (scope && !scope.set.has(identifier.name)) scope = scope.upper;
  const node = scope?.set.get(identifier.name).defs[0]?.node;
  return [node, node?.init].find(isFunction);
}

/** The names a do-nothing function goes by where it is imported, out of the rule's sight. */
const DO_NOTHING = /^(?:noop|ignore)$/;

/** Statements that hold others: a `try` around one of them guards more than a probe. */
const COMPOUND = /^(?:If|For|ForIn|ForOf|While|DoWhile|Switch|Try|Labeled|Block)/;

const isProbe = ({ body }) =>
  body.length === 0 || (body.length === 1 && !COMPOUND.test(body[0].type));

/** The functions of `caught.ts` whose first argument is sent. */
const REPORTERS = /^(?:caught|caughtAs)$/;

/** A name `where` may be: what the report's `source` takes (exceptionReport.ts). */
const NAME = /^[a-z]\w*(?:\.\w+)*$/i;

/** eslint: a handler does something with its error, but where its `try` is one
 *  simple statement, a probe whose failure is its answer; and `caught` names its
 *  place in a literal. */
export const caughtErrorsRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      dropped:
        "[caught-errors] This drops its error, a bug's among them: pass it to caught('module.what', error) from @shared/caught, which stays quiet for an expected one, or throw on with it as the `cause`. Printing it is dropping it too. Only a catch around one simple statement may.",
      where:
        "[caught-errors] The first argument of caught() and caughtAs() is sent with the report: a string literal ('module.what'). An id or a path goes in the note, which stays local.",
    },
  },
  create({ report, sourceCode }) {
    const drop = (node) => report({ node, messageId: 'dropped' });
    const check = (handler) => {
      if (errorReads(sourceCode, handler).every(isIdle)) drop(handler);
    };
    return {
      CatchClause(node) {
        if (!isProbe(node.parent.block)) check(node);
      },
      CallExpression({ callee, arguments: [first] }) {
        if (callee.type === 'MemberExpression' && callee.property.name === 'catch') {
          if (isFunction(first)) check(first);
          if (first?.type === 'MemberExpression' && first.object.name === 'console') drop(first);
          if (first?.type !== 'Identifier') return;
          const named = functionNamed(sourceCode, first);
          const isIgnored = named
            ? errorReads(sourceCode, named).length === 0
            : DO_NOTHING.test(first.name);
          if (isIgnored) drop(first);
        } else if (callee.type === 'Identifier' && REPORTERS.test(callee.name)) {
          if (typeof first?.value !== 'string' || !NAME.test(first.value))
            report({ node: first ?? callee, messageId: 'where' });
        }
      },
    };
  },
};
