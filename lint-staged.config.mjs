// Function config (not the package.json JSON form) so the type-check and
// boundary tasks can run WITHOUT the staged filenames appended — `tsc` needs the
// whole project, and the boundary check the whole graph (a cycle runs through
// files nobody staged). lint-staged stashes unstaged changes first, so both run
// against the exact snapshot being committed.
export default {
  '*.{ts,tsx}': (files) => {
    const list = files.map((f) => `'${f}'`).join(' ');
    return [
      `prettier --write ${list}`,
      `eslint --fix ${list}`,
      'pnpm type-check',
      'pnpm lint:boundaries',
    ];
  },
  '*.{json,md,css}': 'prettier --write',
};
