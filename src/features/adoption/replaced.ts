/** Enabling again the workspace assets an adoption disabled, once it's undone. */
import { selectionState, withSelection } from "../../config/environment.js";
import { readSettings, saveSettings } from "../../config/settings.js";
import type { AdoptedItem, Adoption } from "./record.js";

/** Enables what `items` replaced; the next sync installs it or reports the clash. */
export async function enableReplaced(
  record: Adoption,
  items: readonly AdoptedItem[],
  home: string,
) {
  const ids = (record.replaced ?? [])
    .filter((asset) => items.some((item) => item.copy === asset.copy))
    .map((asset) => asset.assetId);

  const settings = ids.length ? await readSettings(home) : null;
  if (!settings) {
    return;
  }

  const selection = selectionState(settings);
  await saveSettings(
    withSelection(settings, {
      ...selection,
      disabledAssetIds: selection.disabledAssetIds.filter(
        (id) => !ids.includes(id),
      ),
    }),
    home,
  );
}
