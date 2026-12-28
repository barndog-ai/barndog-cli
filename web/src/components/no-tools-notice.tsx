import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { navigate } from "@/lib/router";
import type { AppState } from "@/lib/labels";
import { Notice } from "./notice";

/** Why nothing gets installed, however often it syncs, while every coding tool is off. */
export function NoToolsNotice({ state }: { state: AppState }) {
  const waiting = state.assets.some((asset) => asset.state === "pending");
  if (!waiting || state.harnesses.some((tool) => tool.enabled)) {
    return null;
  }

  return (
    <Notice
      tone="warning"
      title="No coding tool is turned on"
      action={
        <Button variant="outline" size="sm" onClick={() => navigate("/tools")}>
          Open Coding tools
          <IconArrowRight data-icon="inline-end" />
        </Button>
      }
    >
      Your assets are installed once you turn one on.
    </Notice>
  );
}
