/** A model's id as people say it: `claude-opus-5-6` is "Opus 5.6"; an id of another shape stays as it is. */
export function modelName(id: string): string {
  const [, family, version] = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/.exec(id) ?? [];
  if (!family || !version) return id;
  return `${family[0]!.toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}`;
}
