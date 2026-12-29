import { useQuery } from "@tanstack/react-query";
import { call, type Input, type Output, type RouteName } from "./api";

/** Reads one route; refetched after every change, as `useRun()` invalidates all. */
export function useRoute<K extends RouteName>(
  route: K,
  input: Input<K>,
  options: {
    enabled?: boolean;
    /** Asks anew each time it's shown, for a check the person starts. */
    fresh?: boolean;
  } = {},
) {
  return useQuery<Output<K>>({
    queryKey: [route, input],
    queryFn: () => call(route, input),
    enabled: options.enabled,
    ...(options.fresh ? { gcTime: 0, refetchOnWindowFocus: false } : {}),
  });
}

/** The workspace, tools and every asset; most pages start here. */
export const useAppState = () => useRoute("state", {});
