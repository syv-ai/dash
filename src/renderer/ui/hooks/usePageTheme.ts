import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

const current = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');

/** The theme now on the page, for a picture drawn in its colours: CSS follows the theme by itself. */
export function usePageTheme(): 'dark' | 'light' {
  return useSyncExternalStore(subscribe, current);
}
