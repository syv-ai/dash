import { FakeDiffEditor, fakeMonaco } from './fakeEditor';
import { textModelMonaco } from './textModels';

/**
 * Monaco for a mounted pane: real text models, and a widget that is a text
 * area with the modified side's text, which takes the keyboard. In a file of
 * its own, as a `vi.mock` factory that imported the pane would wait on itself.
 */
export function pageMonaco() {
  const models = textModelMonaco();
  const createDiffEditor = (el: HTMLElement) => {
    const widget = new FakeDiffEditor();
    const input = el.appendChild(document.createElement('textarea'));
    input.setAttribute('aria-label', 'Source');
    widget.modified.focus = () => input.focus();
    widget.modified.onDidChangeModel(() => (input.value = widget.modified.getValue()));
    return Object.assign(widget, {
      getContainerDomNode: () => el,
      dispose: () => input.remove(),
    });
  };
  return {
    ...fakeMonaco,
    Uri: models.Uri,
    editor: {
      ...fakeMonaco.editor,
      ...models.editor,
      createDiffEditor,
    },
  };
}
