import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge taught Dash's theme (index.css `@theme`): the six text sizes
 * and five radii, so `text-sm` vs `text-ink-2` and `rounded-md` vs `rounded-xl`
 * resolve as size/colour and radius/radius; and the motion durations
 * (`duration-quick|calm|slow`).
 */
const twMerge = extendTailwindMerge({
  override: {
    theme: {
      text: ['xs', 'sm', 'base', 'md', 'lg', 'xl'],
      radius: ['sm', 'md', 'lg', 'xl', '2xl'],
    },
  },
  extend: {
    classGroups: {
      duration: [{ duration: ['quick', 'calm', 'slow'] }],
    },
  },
});

/** Join class names (clsx) and let later Tailwind classes win (tailwind-merge). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
