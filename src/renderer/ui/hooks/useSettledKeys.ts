import { useEffect, useState } from 'react';

const STILL_MS = 600;

/**
 * False until no key was pressed for a moment since this mounted: a prompt opens
 * in place of the message box, and what was being typed there must not answer it.
 */
export function useSettledKeys(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (settled) return undefined;
    const wait = () => setTimeout(() => setSettled(true), STILL_MS);
    let timer = wait();
    const again = () => {
      clearTimeout(timer);
      timer = wait();
    };
    window.addEventListener('keydown', again, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', again, true);
    };
  }, [settled]);
  return settled;
}
