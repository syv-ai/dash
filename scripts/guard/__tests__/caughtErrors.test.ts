import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { caughtErrorsRule } from '../caughtErrors.mjs';

const linter = new Linter({ configType: 'flat' });

/** What the rule says of `code`: `dropped`, `where`. */
function findings(code: string): (string | undefined)[] {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: { faults: { rules: { 'caught-errors': caughtErrorsRule } } },
      rules: { 'faults/caught-errors': 'error' },
    },
    'src/main/a.ts',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.messageId);
}

describe('faults/caught-errors', () => {
  it.each([
    ['a wide catch with no error', 'try { a(); b(); } catch { c(); }'],
    ['a wide catch that never reads its error', 'try { a(); b(); } catch (err) { c(); }'],
    ['a wide catch that reads another `err`', 'try { a(); b(); } catch (err) { c((err) => err); }'],
    ['a promise handler with no error', 'a().catch(() => null);'],
    ['a promise handler that never reads its error', 'a()?.catch(function (err) { b(); });'],
  ])('flags %s', (_what, code) => {
    expect(findings(code)).toEqual(['dropped']);
  });

  it.each([
    ['a probe: a catch around one statement', 'try { a(); } catch { b(); }'],
    [
      'a wide catch that hands its error on',
      "try { a(); b(); } catch (err) { caught('a.b', err); }",
    ],
    ['a wide catch that reads a part of it', 'try { a(); b(); } catch ({ code }) { c(code); }'],
    ['a promise handler that hands it on', "a().catch((err) => caught('a.b', err));"],
    ['a handler with a name', 'a().catch(report);'],
    ['a try with no catch', 'try { a(); b(); } finally { c(); }'],
  ])('leaves %s alone', (_what, code) => {
    expect(findings(code)).toEqual([]);
  });

  it.each([
    ['a template', 'caught(`quit.${name}`, err);'],
    ['a variable', 'caught(where, err);'],
    ['words with a path in them', "caught('read /etc/hosts', err);"],
    ['nothing', 'caught();'],
  ])('flags a place named by %s', (_what, code) => {
    expect(findings(code)).toEqual(['where']);
  });
});
