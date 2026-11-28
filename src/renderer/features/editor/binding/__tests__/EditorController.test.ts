import { describe, expect, it } from 'vitest';
import { FakeDiffEditor, fakeMonaco } from '../../__tests__/helpers/fakeEditor';
import { EditorController, type EditorExtension } from '../EditorController';

/*
 * The controller's own rules, whatever its extensions do: when each attaches,
 * hears a new context and is let go.
 */

interface Ctx {
  file: string;
}

/** An extension that writes down what happens to it. */
function recorder(name: string, log: string[]): EditorExtension<Ctx> {
  return {
    attach(_editor, ctx) {
      log.push(`${name} attach ${ctx.file}`);
      return {
        update: (next, prev) => void log.push(`${name} update ${prev.file}→${next.file}`),
        dispose: () => void log.push(`${name} dispose`),
      };
    },
  };
}

function setup() {
  const log: string[] = [];
  const controller = new EditorController<Ctx>([recorder('a', log), recorder('b', log)]);
  return { log, controller, widget: new FakeDiffEditor() };
}

describe('EditorController', () => {
  it('attaches its extensions, in order, with the first context after a widget is bound', () => {
    const { log, controller, widget } = setup();
    controller.update({ file: 'early' });
    expect(log).toEqual([]);
    controller.bind(widget.asMonaco, fakeMonaco);
    expect(log).toEqual([]);
    controller.update({ file: 'x' });
    expect(log).toEqual(['a attach x', 'b attach x']);
  });

  it('hands each later context to every extension, with the one before it', () => {
    const { log, controller, widget } = setup();
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.update({ file: 'x' });
    log.length = 0;
    controller.update({ file: 'y' });
    expect(log).toEqual(['a update x→y', 'b update x→y']);
  });

  it('says nothing for the same context again', () => {
    const { log, controller, widget } = setup();
    const ctx = { file: 'x' };
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.update(ctx);
    log.length = 0;
    controller.update(ctx);
    expect(log).toEqual([]);
  });

  it('lets go of the widget it had, last extension first, when another is bound', () => {
    const { log, controller, widget } = setup();
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.update({ file: 'x' });
    log.length = 0;
    controller.bind(new FakeDiffEditor().asMonaco, fakeMonaco);
    expect(log).toEqual(['b dispose', 'a dispose']);
    controller.update({ file: 'x' });
    expect(log.slice(2)).toEqual(['a attach x', 'b attach x']);
  });

  it('publishes the widget it is bound to, and null once unbound', () => {
    const { controller, widget } = setup();
    const seen: unknown[] = [];
    controller.editor.subscribe(() => seen.push(controller.editor.get()?.diff ?? null));
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.bind(null);
    expect(seen).toEqual([widget.asMonaco, null]);
  });

  it('dispose is idempotent', () => {
    const { log, controller, widget } = setup();
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.update({ file: 'x' });
    log.length = 0;
    controller.dispose();
    controller.dispose();
    expect(log).toEqual(['b dispose', 'a dispose']);
  });

  it('an extension that throws on dispose does not keep the others attached', () => {
    const log: string[] = [];
    const broken: EditorExtension<Ctx> = {
      attach: () => ({
        dispose: () => {
          throw new Error('boom');
        },
      }),
    };
    const controller = new EditorController<Ctx>([recorder('a', log), broken]);
    controller.bind(new FakeDiffEditor().asMonaco, fakeMonaco);
    controller.update({ file: 'x' });
    expect(() => controller.dispose()).not.toThrow();
    expect(log).toEqual(['a attach x', 'a dispose']);
  });
});
