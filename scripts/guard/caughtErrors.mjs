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

/** What makes words of an error (renderer/lib, renderer/platform). */
const WORDS = /^(?:errorText|problemOf|String)$/;

/** Whether a reference only makes words of the error, for the person or the
 *  caller to read, or asks `instanceof Error` to. */
function isWords({ identifier }) {
  let node = identifier;
  while (/^TS(?:As|NonNull|Satisfies)/.test(node.parent.type)) node = node.parent;
  const { parent } = node;
  return (
    (parent.type === 'CallExpression' &&
      parent.arguments[0] === node &&
      WORDS.test(parent.callee.name)) ||
    (parent.type === 'MemberExpression' &&
      parent.object === node &&
      parent.property.name === 'message') ||
    (parent.type === 'BinaryExpression' &&
      parent.operator === 'instanceof' &&
      parent.right.name === 'Error') ||
    parent.type === 'TemplateLiteral'
  );
}

/** Whether a handler ends by throwing: its words are the next one's to report. */
const throwsOn = ({ body }) => (body.body ?? body).at?.(-1)?.type === 'ThrowStatement';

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
const REPORTERS = /^(?:caught|caughtAs|caughtParts)$/;

/** A name `where` may be: what the report's `source` takes (exceptionReport.ts). */
const NAME = /^[a-z]\w*(?:\.\w+)*$/i;

/** The place in a promise's call of the handler that takes its error. */
const HANDLER_AT = { catch: 0, then: 1 };

/** eslint: a handler does something with its error, but where its `try` is one
 *  simple statement, a probe whose failure is its answer; one that makes words of
 *  it does more than that, a probe's too; and `caught` names its place in a literal. */
export const caughtErrorsRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      dropped:
        "[caught-errors] This drops its error, a bug's among them: pass it to caught('module.what', error) from @shared/caught, which stays quiet for an expected one, or throw on with it as the `cause`. Printing it is dropping it too. Only a catch around one simple statement may.",
      shown:
        "[caught-errors] This only makes words of its error, so a bug is shown and never reported: call caught('module.what', error) from @shared/caught beside them, or toast.failure(title, error) for a toast.",
      where:
        "[caught-errors] The first argument of caught(), caughtAs() and caughtParts() is sent with the report: a string literal ('module.what'). An id or a path goes in the note, which stays local.",
    },
  },
  create({ report, sourceCode }) {
    // `mayPrint`: a function with a name that prints its error is written to do that.
    const check = (handler, { at = handler, isAnswer = false, mayPrint = false } = {}) => {
      const reads = errorReads(sourceCode, handler);
      const used = reads.filter((read) => !isIdle(read));
      if (used.length > 0) {
        if (used.every(isWords) && !throwsOn(handler)) report({ node: at, messageId: 'shown' });
      } else if (!isAnswer && !(mayPrint && reads.length > 0)) {
        report({ node: at, messageId: 'dropped' });
      }
    };
    /** The same function for both ends goes on either way: the promise's holder has its error. */
    const isEitherWay = (name, [done, failed]) =>
      name === 'then' && sourceCode.getText(done) === sourceCode.getText(failed);
    return {
      CatchClause(node) {
        check(node, { isAnswer: isProbe(node.parent.block) });
      },
      CallExpression({ callee, arguments: args }) {
        if (callee.type === 'MemberExpression' && Object.hasOwn(HANDLER_AT, callee.property.name)) {
          const { name } = callee.property;
          const handler = args[HANDLER_AT[name]];
          if (!handler || isEitherWay(name, args)) return;
          if (isFunction(handler)) check(handler);
          if (handler.type === 'MemberExpression' && handler.object.name === 'console')
            report({ node: handler, messageId: 'dropped' });
          if (handler.type !== 'Identifier') return;
          const named = functionNamed(sourceCode, handler);
          if (named) check(named, { at: handler, mayPrint: true });
          else if (DO_NOTHING.test(handler.name)) report({ node: handler, messageId: 'dropped' });
        } else if (callee.type === 'Identifier' && REPORTERS.test(callee.name)) {
          const [first] = args;
          if (typeof first?.value !== 'string' || !NAME.test(first.value))
            report({ node: first ?? callee, messageId: 'where' });
        }
      },
    };
  },
};
