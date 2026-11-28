import type { editor as monacoEditor } from 'monaco-editor';
import { createSignal, type Signal } from './signal';

export type Monaco = typeof import('monaco-editor');

/** A mounted diff widget, as extensions see it. */
export interface BoundEditor {
  diff: monacoEditor.IStandaloneDiffEditor;
  /** The diff's modified side: where most of what is drawn goes. */
  modified: monacoEditor.IStandaloneCodeEditor;
  original: monacoEditor.IStandaloneCodeEditor;
  monaco: Monaco;
}

/** What an extension holds on one widget. */
export interface Attachment<C> {
  /** A new context (another file, view, toggle): `prev` is the one before. */
  update?(ctx: C, prev: C): void;
  /** Let go of every listener, decoration and timer made on the widget. */
  dispose(): void;
}

/**
 * One thing the editor does on its Monaco widget (its models, blame, the
 * lines a show points at). It lives as long as its pane; what it makes on a
 * widget lives in the `Attachment`, so a pane whose widget is replaced starts
 * clean. What it tells React goes through signals it owns.
 */
export interface EditorExtension<C> {
  attach(editor: BoundEditor, ctx: C): Attachment<C>;
}

/** An extension told one part of a wider context. */
export function onPart<C, P>(
  extension: EditorExtension<P>,
  part: (ctx: C) => P,
): EditorExtension<C> {
  return {
    attach(editor, ctx) {
      const attachment = extension.attach(editor, part(ctx));
      return {
        update: (next, prev) => attachment.update?.(part(next), part(prev)),
        dispose: () => attachment.dispose(),
      };
    },
  };
}

/**
 * Binds a pane's extensions to its Monaco widget, outside React. A pane
 * `bind`s the widget when it mounts and hands over its context after each
 * render (`useEditorBinding`); the controller attaches the extensions with
 * the first context a widget sees, forwards the later ones, and disposes
 * them, last first, when the widget goes.
 */
export class EditorController<C> {
  /** The widget bound now, for what React draws around it. */
  readonly editor: Signal<BoundEditor | null> = createSignal<BoundEditor | null>(null);
  private attachments: Attachment<C>[] | null = null;
  private ctx: C | undefined;

  constructor(private readonly extensions: readonly EditorExtension<C>[]) {}

  /** The pane's widget mounted (or, with null, is going): what was attached
   *  to the one before is disposed first. */
  bind(diff: monacoEditor.IStandaloneDiffEditor | null, monaco?: Monaco): void {
    this.detach();
    this.editor.set(
      diff && monaco
        ? { diff, modified: diff.getModifiedEditor(), original: diff.getOriginalEditor(), monaco }
        : null,
    );
  }

  /** The pane's context as of its latest render. */
  update(ctx: C): void {
    const prev = this.ctx;
    this.ctx = ctx;
    const editor = this.editor.get();
    if (!editor) return;
    if (!this.attachments) {
      this.attachments = [];
      // One at a time, so a throw half way leaves the attached ones disposable.
      for (const extension of this.extensions) this.attachments.push(extension.attach(editor, ctx));
      return;
    }
    if (prev === undefined || prev === ctx) return;
    for (const attachment of this.attachments) attachment.update?.(ctx, prev);
  }

  /** Idempotent. */
  dispose(): void {
    this.bind(null);
  }

  private detach(): void {
    const attachments = this.attachments;
    this.attachments = null;
    if (!attachments) return;
    for (const attachment of attachments.reverse()) {
      try {
        attachment.dispose();
      } catch (error) {
        console.error('[editor] an extension threw on dispose', error);
      }
    }
  }
}
