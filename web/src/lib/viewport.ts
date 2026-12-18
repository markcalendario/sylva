import { useSyncExternalStore } from "react";

/**
 * A phone, or a window dragged that narrow. Kept in step with the
 * `max-width: 720px` block in app.css — the stylesheet does the layout, and
 * this is only for the few things CSS can't do, like closing the drawer.
 */
const NARROW = "(max-width: 720px)";

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function useNarrow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}
