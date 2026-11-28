import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import { FakeDiffEditor, fakeMonaco } from '../../__tests__/helpers/fakeEditor';
import { EditorController, type EditorExtension } from '../EditorController';

/*
 * The hook as a pane uses it: the widget its host mounts is bound, and each
 * render's context reaches the controller's extensions.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);
const { useEditorBinding } = await import('../useEditorBinding');

interface Ctx {
  file: string;
}

afterEach(unmountAll);

describe('useEditorBinding', () => {
  it('binds the widget its host mounts, hands over each render’s context, and lets go on unmount', () => {
    const log: string[] = [];
    const extension: EditorExtension<Ctx> = {
      attach(_editor, ctx) {
        log.push(`attach ${ctx.file}`);
        return {
          update: (next, prev) => void log.push(`${prev.file}→${next.file}`),
          dispose: () => void log.push('dispose'),
        };
      },
    };
    const controller = new EditorController<Ctx>([extension]);
    let file = 'a.ts';
    const hook = renderHook(() => useEditorBinding(controller, { file }));
    expect(log).toEqual([]);

    // The host's mount, then the render that follows what the controller published.
    hook.result(new FakeDiffEditor().asMonaco, fakeMonaco);
    hook.rerender();
    expect(log).toEqual(['attach a.ts']);

    file = 'b.ts';
    hook.rerender();
    expect(log).toEqual(['attach a.ts', 'a.ts→b.ts']);

    hook.result(null);
    expect(log.at(-1)).toBe('dispose');
    expect(controller.editor.get()).toBeNull();
  });
});
