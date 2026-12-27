// What Dash's own mod posted from a session, as one post with an item of every
// kind seen, each with every field seen: the same however the posts were cut up
// in time.

/** Says which kind an item is. */
const kindOf = ({ kind, source }) => kind ?? source;
/** Words of Claude Code's or the mod's; any other text or number is the machine's or the clock's. */
const KEPT = new Set(['kind', 'source', 'status']);

function shapeOf(value, key) {
  if (Array.isArray(value)) return value.map((item) => shapeOf(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, held]) => [name, shapeOf(held, name)]),
    );
  }
  if (typeof value === 'string') return KEPT.has(key) ? value : 'text';
  return typeof value === 'number' ? 1 : value;
}

/** Both, the later's fields first but where they are null. */
function merged(before = {}, after) {
  const said = Object.entries(after).filter(([key, value]) => value !== null || !(key in before));
  return { ...before, ...Object.fromEntries(said) };
}

/** The lines of the one post that stands for `posts`. */
export function shapeOfPosts(posts) {
  if (!posts.length) throw new Error("Dash's mod posted nothing");
  const all = {};
  for (const [key, value] of posts.map((post) => shapeOf(post)).flatMap(Object.entries)) {
    if (!Array.isArray(value)) all[key] = value;
    else {
      all[key] ??= new Map();
      for (const item of value) {
        all[key].set(kindOf(item), merged(all[key].get(kindOf(item)), item));
      }
    }
  }
  return JSON.stringify(
    all,
    (_key, value) =>
      value instanceof Map
        ? [...value]
            .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
            .map(([, item]) => item)
        : value,
    2,
  ).split('\n');
}
