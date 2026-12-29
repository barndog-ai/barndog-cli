/**
 * A small history router. Pages are paths; list filters live in the query
 * string, so a reload or the back button keeps what the person was looking at.
 */
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

window.addEventListener("popstate", notify);

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

const snapshot = () => window.location.pathname + window.location.search;

export function navigate(to: string, options: { replace?: boolean } = {}) {
  if (to === snapshot()) {
    return;
  }

  if (options.replace) {
    history.replaceState(null, "", to);
  } else {
    history.pushState(null, "", to);
  }

  notify();
}

/** The current path, such as `/skills`. */
export function usePath(): string {
  const location = useSyncExternalStore(subscribe, snapshot);

  return location.split("?")[0] ?? "/";
}

/**
 * One query-string value, with a setter that replaces the history entry, so
 * typing in a search box doesn't fill the back button.
 */
export function useQueryParam(
  key: string,
  fallback = "",
): [string, (value: string) => void] {
  const location = useSyncExternalStore(subscribe, snapshot);
  const params = new URLSearchParams(location.split("?")[1] ?? "");
  const value = params.get(key) ?? fallback;

  const set = useCallback(
    (next: string) => {
      const current = new URLSearchParams(window.location.search);
      if (next === fallback || next === "") {
        current.delete(key);
      } else {
        current.set(key, next);
      }

      const query = current.toString();
      navigate(`${window.location.pathname}${query ? `?${query}` : ""}`, {
        replace: true,
      });
    },
    [key, fallback],
  );

  return [value, set];
}
