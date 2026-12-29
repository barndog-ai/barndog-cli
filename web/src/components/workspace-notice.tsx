import { FixSteps } from "./fix-steps";
import { Message } from "./message";
import { Notice } from "./notice";
import type { AppState } from "@/lib/labels";

/** What the lists can't show right now because the workspace couldn't be read, and the fix. */
export function WorkspaceNotice({ state }: { state: AppState }) {
  const { offline, catalogProblem, assets } = state;
  const problem = offline ?? catalogProblem?.message;
  if (!problem) {
    return null;
  }

  // A Git workspace that was fetched before still lists everything it had then.
  const machineOnly = assets.every((asset) => asset.origin === "—");
  let title = "Couldn't load what you can install";
  if (offline) {
    title = machineOnly
      ? "Showing what's on this machine only"
      : "Showing your workspace as last fetched";
  }

  return (
    <Notice tone="warning" title={title}>
      <p>
        <Message text={problem} />
      </p>
      <FixSteps
        linked
        fix={catalogProblem?.fix}
        command={catalogProblem?.command}
        className="mt-2"
      />
    </Notice>
  );
}
