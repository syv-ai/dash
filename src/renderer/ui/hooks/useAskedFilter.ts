import { useEffect, useState } from 'react';
import { useLatest } from './useLatest';

/** How long the typing pauses before the next text is asked for. */
const PAUSE_MS = 300;

/**
 * The text of a filter whose list is filtered elsewhere, one text at a time:
 * `shown` is what the list is filtered by, `ask` has it filtered anew (false
 * when that failed, which gives the last text back). While `isPending`, what
 * the list shows is for an earlier text.
 */
export function useAskedFilter(shown: string, ask: (text: string) => Promise<boolean>) {
  const [text, setText] = useState(shown);
  const [lastShown, setLastShown] = useState(shown);
  /** The last text it was asked for: the list may say it otherwise. */
  const [asked, setAsked] = useState(shown);
  const [isAsking, setIsAsking] = useState(false);
  const wanted = text.trim();
  const isPending = isAsking || wanted !== asked;
  // The list is filtered by something else of its own accord (another tab).
  // Set while rendering, React's own way for state that follows a prop.
  if (shown !== lastShown) {
    setLastShown(shown);
    if (!isPending && shown !== wanted) {
      setText(shown);
      setAsked(shown);
    }
  }

  const askLatest = useLatest(async () => {
    if (isAsking || !isPending) return;
    setIsAsking(true);
    const isDone = await ask(wanted);
    setIsAsking(false);
    if (isDone) setAsked(wanted);
    else setText((now) => (now.trim() === wanted ? asked : now));
  });
  useEffect(() => {
    if (isAsking || wanted === asked) return undefined;
    const timer = setTimeout(() => void askLatest.current(), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [wanted, asked, isAsking, askLatest]);

  return { text, setText, isPending, askNow: () => void askLatest.current() };
}
