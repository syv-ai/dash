import * as React from 'react';

/** Whether the component has been there for `ms` (read once, at mount): for what would only flash by if it showed at once. */
export function useLasted(ms: number): boolean {
  const [first] = React.useState(ms);
  const [hasLasted, setHasLasted] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setHasLasted(true), first);
    return () => clearTimeout(timer);
  }, [first]);
  return hasLasted;
}
