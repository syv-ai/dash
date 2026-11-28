// Runtime half of the path aliases (tsconfig.main.json `paths`): tsc leaves
// `@main/*` and `@shared/*` in the emitted require() calls, so entry.ts
// rewrites them to the compiled folders, dist/main/main and dist/main/shared.
// No imports: entry.ts installs this before anything else loads.

/** The folder beside `dir` named `name`, in `dir`'s own separators. */
function sibling(dir: string, name: string): string {
  return dir.replace(/[^\\/]+[\\/]*$/, name);
}

/** Rewrites an aliased request to a path under `mainDir` (the compiled `main` folder); any other request is returned unchanged. */
export function resolveAlias(request: string, mainDir: string): string {
  if (request.startsWith('@shared/')) {
    return `${sibling(mainDir, 'shared')}/${request.slice('@shared/'.length)}`;
  }
  if (request.startsWith('@main/')) return `${mainDir}/${request.slice('@main/'.length)}`;
  return request;
}
