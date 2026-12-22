// Stripping a run of given characters from a string's ends by a scan, not a
// regex: `/\/+$/` and the like retry at every character of a long run, so they
// take quadratic time on one.

/** `text` without the characters of `chars` (each one UTF-16 unit) at its end. */
export function trimEnd(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** `text` without the characters of `chars` (each one UTF-16 unit) at either end. */
export function trim(text: string, chars: string): string {
  const end = trimEnd(text, chars);
  let start = 0;
  while (start < end.length && chars.includes(end[start]!)) start++;
  return end.slice(start);
}
