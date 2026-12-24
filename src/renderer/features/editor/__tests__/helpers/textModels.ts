import './monacoOnPosix';
import { URI } from 'monaco-editor/esm/vs/base/common/uri.js';
import { ILanguageService } from 'monaco-editor/esm/vs/editor/common/languages/language.js';
import {
  ILanguageConfigurationService,
  LanguageConfigurationService,
} from 'monaco-editor/esm/vs/editor/common/languages/languageConfigurationRegistry.js';
import { LanguageService } from 'monaco-editor/esm/vs/editor/common/services/languageService.js';
import { ModelService } from 'monaco-editor/esm/vs/editor/common/services/modelService.js';
import { ITreeSitterLibraryService } from 'monaco-editor/esm/vs/editor/common/services/treeSitter/treeSitterLibraryService.js';
import { InstantiationService } from 'monaco-editor/esm/vs/platform/instantiation/common/instantiationService.js';
import { ServiceCollection } from 'monaco-editor/esm/vs/platform/instantiation/common/serviceCollection.js';
import { IUndoRedoService } from 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedo.js';
import { UndoRedoService } from 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedoService.js';
import type { editor as monacoEditor } from 'monaco-editor';

/*
 * Monaco's own model service and text models, under node: decorations, edit
 * events, undo and redo, version ids, and a closed file's undo stack kept for
 * its reopening, all the real ones, which a recording fake could only
 * imitate. Built from Monaco's common layer with the few services they ask
 * for, so no DOM is needed. Stands in for `monaco-workers` where a test wants
 * `models.ts` on real models (`vi.mock`).
 */
export function textModelMonaco() {
  const config = {
    getValue: () => undefined,
    onDidChangeConfiguration: () => ({ dispose() {} }),
  };
  const languages = new LanguageService();
  const languageConfig = new LanguageConfigurationService(config, languages);
  const undoRedo = new UndoRedoService({}, {});
  const instantiation = new InstantiationService(
    new ServiceCollection(
      [ILanguageService, languages],
      [ILanguageConfigurationService, languageConfig],
      [IUndoRedoService, undoRedo],
      [ITreeSitterLibraryService, { supportsLanguage: () => false }],
    ),
  );
  const models = new ModelService(config, { getEOL: () => '\n' }, undoRedo, instantiation);
  return {
    Uri: URI,
    editor: {
      createModel: (text: string, _language: string, uri: unknown): monacoEditor.ITextModel =>
        models.createModel(text, null, uri),
      setModelLanguage: () => {},
    },
  };
}
