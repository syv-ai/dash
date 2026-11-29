// Monaco's common-layer modules ship no type declarations. Typed here only as
// far as `textModels.ts` builds real text models from them under node.

declare module 'monaco-editor/esm/vs/editor/common/services/modelService.js' {
  export const ModelService: new (
    config: unknown,
    resourceProperties: unknown,
    undoRedo: unknown,
    instantiation: unknown,
  ) => {
    createModel(
      text: string,
      language: null,
      uri: unknown,
    ): import('monaco-editor').editor.ITextModel;
  };
}
declare module 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedo.js' {
  export const IUndoRedoService: unknown;
}
declare module 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedoService.js' {
  export const UndoRedoService: new (dialogs: unknown, notifications: unknown) => unknown;
}
declare module 'monaco-editor/esm/vs/editor/common/services/languageService.js' {
  export const LanguageService: new () => unknown;
}
declare module 'monaco-editor/esm/vs/editor/common/languages/language.js' {
  export const ILanguageService: unknown;
}
declare module 'monaco-editor/esm/vs/editor/common/languages/languageConfigurationRegistry.js' {
  export const ILanguageConfigurationService: unknown;
  export const LanguageConfigurationService: new (config: unknown, languages: unknown) => unknown;
}
declare module 'monaco-editor/esm/vs/editor/common/services/treeSitter/treeSitterLibraryService.js' {
  export const ITreeSitterLibraryService: unknown;
}
declare module 'monaco-editor/esm/vs/platform/instantiation/common/instantiationService.js' {
  export const InstantiationService: new (services: unknown) => unknown;
}
declare module 'monaco-editor/esm/vs/platform/instantiation/common/serviceCollection.js' {
  export const ServiceCollection: new (...entries: Array<[unknown, unknown]>) => unknown;
}
declare module 'monaco-editor/esm/vs/base/common/uri.js' {
  export const URI: {
    file(path: string): import('monaco-editor').Uri;
    parse(value: string): import('monaco-editor').Uri;
    from(components: {
      scheme: string;
      path?: string;
      query?: string;
    }): import('monaco-editor').Uri;
  };
}
