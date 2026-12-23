/**
 * The workspace assets an adoption disables because the developer chose their
 * own asset of the same name, and enables again when that adoption is undone.
 */
import { selectionState, withSelection } from "../../config/environment.js";
import { readSettings, saveSettings } from "../../config/settings.js";
import type { AdoptedItem, Adoption } from "./record.js";

async function changeDisabled(
  change: (disabled: readonly string[]) => string[],
  home: string,
) {
  const settings = await readSettings(home);
  if (!settings) {
    return;
  }

  const selection = selectionState(settings);
  await saveSettings(
    withSelection(settings, {
      ...selection,
      disabledAssetIds: change(selection.disabledAssetIds),
    }),
    home,
  );
}

export async function disableReplaced(record: Adoption, home: string) {
  const ids = (record.replaced ?? []).map((asset) => asset.assetId);
  if (ids.length) {
    await changeDisabled(
      (disabled) => [...new Set([...disabled, ...ids])],
      home,
    );
  }
}

/** Enables what `items` replaced; the next sync installs it or reports the clash. */
export async function enableReplaced(
  record: Adoption,
  items: readonly AdoptedItem[],
  home: string,
) {
  const ids = (record.replaced ?? [])
    .filter((asset) => items.some((item) => item.copy === asset.copy))
    .map((asset) => asset.assetId);

  if (ids.length) {
    await changeDisabled(
      (disabled) => disabled.filter((id) => !ids.includes(id)),
      home,
    );
  }
}
