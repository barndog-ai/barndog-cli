import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { App } from "@/app";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";

/**
 * Reads come from local files and the workspace, so they're fresh until a
 * change invalidates them; a refused request isn't retried.
 */
const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => !(error instanceof ApiError) && count < 2,
    },
  },
});

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ThemeProvider cookieName="barndog-theme">
        <QueryClientProvider client={queries}>
          <App />
          {/* Messages sit above the bar of chosen rows, not over it. */}
          <Toaster className="in-[:root:has([data-slot=selection-bar])]:bottom-20" />
        </QueryClientProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
