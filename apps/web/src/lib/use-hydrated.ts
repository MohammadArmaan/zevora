import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * False while React is matching the server's HTML, true afterwards. Anything that depends on
 * data only the browser has must wait for it: a late-hydrating part of the page can otherwise
 * render that data over server HTML that shows the loading state.
 */
export const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
