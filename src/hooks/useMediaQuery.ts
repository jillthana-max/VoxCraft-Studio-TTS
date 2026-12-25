import { useCallback, useSyncExternalStore } from 'react';

/** Phones and small tablets (below Tailwind's `lg`) get the one-screen, three-step studio. */
export const COMPACT_QUERY = '(max-width: 1023.98px)';

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
