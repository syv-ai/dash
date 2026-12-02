/// <reference types="vite/client" />

declare module '*.wav' {
  const src: string;
  export default src;
}

declare module '*.mp3' {
  const src: string;
  export default src;
}

// Monaco's editor.api is the core entry: DiffEditor + Editor + the API surface,
// without the four language-service contribution modules (ts/css/html/json)
// that would each pull in their own worker via Vite's `?worker` suffix.
declare module 'monaco-editor/esm/vs/editor/editor.api' {
  export * from 'monaco-editor';
}

declare module 'monaco-editor/esm/vs/editor/browser/widget/diffEditor/features/overviewRulerFeature' {
  export class OverviewRulerFeature {
    static ONE_OVERVIEW_WIDTH: number;
    static ENTIRE_DIFF_OVERVIEW_WIDTH: number;
  }
}

// The editor's opener service (features/editor/linkOpener.ts), typed to the
// calls made on it.
declare module 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js' {
  export const StandaloneServices: {
    get(id: unknown): {
      open(target: string): Promise<boolean>;
      registerOpener(opener: {
        open(target: string | import('monaco-editor').Uri): Promise<boolean>;
      }): import('monaco-editor').IDisposable;
    };
  };
}
declare module 'monaco-editor/esm/vs/platform/opener/common/opener.js' {
  export const IOpenerService: unknown;
}

// Monaco's deep language-contribution modules ship no type declarations.
// TypeScript 6's stricter side-effect-import check (TS2882) needs them declared.
declare module 'monaco-editor/esm/vs/basic-languages/*';

// The JSON language service (see monaco-workers.ts) — typed from the public
// `monaco.json` namespace, which is the same object.
declare module 'monaco-editor/esm/vs/language/json/monaco.contribution' {
  export const jsonDefaults: import('monaco-editor').json.LanguageServiceDefaults;
}
