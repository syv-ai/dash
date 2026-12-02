// Point @monaco-editor/react's loader at the bundled ESM build so it never
// reaches for the CDN (offline packaged apps).
//
// `editor.api`, not the package main: that pulls in the ts/css/html/json
// language services, each bundling its own worker (ts.worker alone is ~7 MB,
// the TypeScript compiler). JSON is the exception: it has no Monarch grammar,
// and its service is small. Grammars come per language, below.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import { OverviewRulerFeature } from 'monaco-editor/esm/vs/editor/browser/widget/diffEditor/features/overviewRulerFeature';
import { loader } from '@monaco-editor/react';
import { devMemoryProbe } from '@renderer/platform';

// Slim the diff editor's overview ruler (15px per side by default). The
// class's static constants are read on every layout pass, so overwriting them
// before any diff editor mounts narrows the strip and the gutter it reserves.
const SLIM_ONE_OVERVIEW_WIDTH = 6;
OverviewRulerFeature.ONE_OVERVIEW_WIDTH = SLIM_ONE_OVERVIEW_WIDTH;
OverviewRulerFeature.ENTIRE_DIFF_OVERVIEW_WIDTH = SLIM_ONE_OVERVIEW_WIDTH * 2;

// Curated basic-language grammars (mirror src/main/services/editor/editorFiles.ts#detectLanguage).
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution';
import 'monaco-editor/esm/vs/basic-languages/ruby/ruby.contribution';
import 'monaco-editor/esm/vs/basic-languages/go/go.contribution';
import 'monaco-editor/esm/vs/basic-languages/rust/rust.contribution';
import 'monaco-editor/esm/vs/basic-languages/java/java.contribution';
import 'monaco-editor/esm/vs/basic-languages/kotlin/kotlin.contribution';
import 'monaco-editor/esm/vs/basic-languages/swift/swift.contribution';
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution';
import 'monaco-editor/esm/vs/basic-languages/scss/scss.contribution';
import 'monaco-editor/esm/vs/basic-languages/html/html.contribution';
import 'monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution';
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution';
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution';
import 'monaco-editor/esm/vs/basic-languages/shell/shell.contribution';
import 'monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution';
import 'monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution';
import 'monaco-editor/esm/vs/basic-languages/php/php.contribution';
import 'monaco-editor/esm/vs/basic-languages/lua/lua.contribution';

// Config files like tsconfig carry comments and trailing commas, so neither
// is flagged.
import { jsonDefaults } from 'monaco-editor/esm/vs/language/json/monaco.contribution';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
jsonDefaults.setDiagnosticsOptions({
  ...jsonDefaults.diagnosticsOptions,
  comments: 'ignore',
  trailingCommas: 'ignore',
});

const w = self as unknown as {
  MonacoEnvironment?: { getWorker: (workerId: string, label: string) => Worker };
  __dashMonacoWorkerInstalled?: boolean;
};

if (!w.__dashMonacoWorkerInstalled) {
  w.MonacoEnvironment = {
    getWorker(_workerId, label) {
      return label === 'json' ? new jsonWorker() : new editorWorker();
    },
  };
  loader.config({ monaco: monaco as unknown as Parameters<typeof loader.config>[0]['monaco'] });
  // The dev memory log's Monaco editors and models, detailed enough to
  // pinpoint a leak, from the moment it loads.
  if (import.meta.env.DEV) {
    devMemoryProbe('monaco', () => ({
      models: monaco.editor.getModels().length,
      editors: monaco.editor.getEditors().length,
      diffEditors: monaco.editor.getDiffEditors().length,
    }));
  }
  w.__dashMonacoWorkerInstalled = true;
}

/** The one Monaco instance, configured above: import it from here so its
 *  workers and grammars are in place before any model or editor exists. */
export { monaco };
