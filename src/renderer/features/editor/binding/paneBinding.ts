import type { LayerContext, LayerExtension } from '../paneLayers';
import { EditorController, onPart } from './EditorController';
import { appearanceExtension, type AppearanceContext } from './extensions/appearance';
import { blameExtension, type BlameContext } from './extensions/blame';
import { bufferExtension, saveActionExtension, type SaveContext } from './extensions/buffer';
import { contextClickExtension } from './extensions/contextClick';
import { cursorBlinkExtension } from './extensions/cursorBlink';
import { focusTargetExtension, type FocusTargetContext } from './extensions/focusTarget';
import { modelsExtension, type ModelsContext } from './extensions/models';
import { railExtension } from './extensions/rail';
import { revealRangeExtension, type RevealRangeContext } from './extensions/revealRange';
import { shownLinesExtension, type ShownLinesContext } from './extensions/shownLines';

/** What a pane tells its Monaco widget's extensions, as of its latest render. */
export type PaneContext = ModelsContext &
  AppearanceContext &
  SaveContext &
  ShownLinesContext &
  RevealRangeContext &
  BlameContext &
  FocusTargetContext & {
    /** What the layers above the editor are told: their extensions' context. */
    layer: LayerContext;
  };

/**
 * One pane's binding to its Monaco widget, for the pane's life: the
 * controller, and the extensions whose findings the pane draws from (each
 * through signals of its own). The models come first: what follows decorates
 * them, and is let go before they are. The layers' extensions (`paneLayers`)
 * come last, told what the pane's render told their hooks.
 */
export function createPaneBinding(layers: readonly LayerExtension[] = []) {
  const models = modelsExtension();
  const buffer = bufferExtension();
  const blame = blameExtension();
  const rail = railExtension();
  const contextClick = contextClickExtension();
  const controller = new EditorController<PaneContext>([
    models,
    appearanceExtension(),
    buffer,
    saveActionExtension(),
    shownLinesExtension(),
    revealRangeExtension(),
    blame,
    rail,
    contextClick,
    focusTargetExtension(),
    cursorBlinkExtension(),
    ...layers.map((extension) => onPart(extension, (ctx: PaneContext) => ctx.layer)),
  ]);
  return { controller, models, buffer, blame, rail, contextClick };
}

export type PaneBinding = ReturnType<typeof createPaneBinding>;
