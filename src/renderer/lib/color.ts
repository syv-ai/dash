/** HSL channels ("220 4% 47%", optionally "/ 0.06") as #rrggbbaa. */
export function hslChannelsToHex(channels: string, alpha = 1): string | null {
  const m = channels.trim().match(/^(-?[\d.]+)\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+))?$/);
  if (!m) return null;
  const h = (((Number(m[1]) % 360) + 360) % 360) / 360;
  const sat = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  const a = (m[4] === undefined ? 1 : Number(m[4])) * alpha;
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  const hex = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(channel(h + 1 / 3))}${hex(channel(h))}${hex(channel(h - 1 / 3))}${hex(a)}`;
}

/** A role token (`--ink-3`, `--select`, …) as a hex colour, for what can't take
 *  a CSS variable (Monaco, a drawn picture), from the theme now on the page;
 *  `fallback` when it can't be read. */
export function roleColor(token: string, fallback: string, alpha = 1): string {
  if (typeof document === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(token);
  return hslChannelsToHex(value, alpha) ?? fallback;
}
