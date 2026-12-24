/** A forge's colour as CSS takes it: both give six hex digits with no `#`, in either case. */
export function forgeColor(hex: string | null | undefined): string | null {
  return hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}
