/** Adds assets to the local folder, as `skills add`, `hooks add` and `mcp add` do. */
import { AddMcp } from "./add-mcp";
import { AddPackages } from "./add-packages";
import { RequestDialog } from "./request-dialog";
import { createStore } from "@/lib/store";
import type { AssetKind } from "@/lib/labels";

/** Which kind the add dialog is adding; null when it's closed. */
export const addRequest = createStore<AssetKind | null>(null);

export function AddDialog() {
  const close = () => addRequest.set(null);

  return (
    <RequestDialog
      request={addRequest.use()}
      onClose={close}
      className="sm:max-w-xl"
    >
      {(kind) =>
        kind === "mcp" ? (
          <AddMcp onDone={close} />
        ) : (
          <AddPackages kind={kind} onDone={close} />
        )
      }
    </RequestDialog>
  );
}
