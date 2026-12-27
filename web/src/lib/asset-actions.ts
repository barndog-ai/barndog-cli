/** The changes a list or a detail panel can make to assets, each confirmed where it removes something. */
import { useCallback } from "react";
import { clashRequest, useRun, useSync } from "./actions";
import { clashOf } from "./sync-summary";
import { countOrName, kinds, type AssetKind, type WebAsset } from "./labels";
import { confirm, renameRequest } from "@/components/dialogs";

export type AssetChange = "install" | "remove" | "enable" | "disable";

const verbs: Record<AssetChange, { doing: string; done: string }> = {
  install: { doing: "Installing", done: "Installed" },
  remove: { doing: "Removing", done: "Removed" },
  enable: { doing: "Enabling", done: "Enabled" },
  disable: { doing: "Disabling", done: "Disabled" },
};

/** Which changes make sense for an asset in its state. */
export function changesFor(asset: WebAsset): AssetChange[] {
  switch (asset.state) {
    case "available":
      return ["install"];
    case "disabled":
      return ["enable", "remove"];
    case "removing":
      return [];
    case "unavailable":
      return ["remove"];
    default:
      return asset.origin === "—" ? [] : ["disable", "remove"];
  }
}

/** Whether it has a name on this machine to change. */
export const canRename = ({ state, origin, invalid }: WebAsset) =>
  state !== "available" && origin !== "—" && !invalid;

/** What removing these does, and whether they can come back. */
function removalText(assets: WebAsset[]) {
  const them = assets.length === 1 ? "it" : "them";

  return assets.every((asset) => asset.state === "unavailable")
    ? `BarnDog takes ${them} out of your coding tools. Your workspace no longer has ${them}, so you can't install ${them} again.`
    : `BarnDog takes ${them} out of your coding tools and stops installing ${them} on this machine, even when a set you follow includes ${them}. You can install ${them} again later.`;
}

export function useAssetActions() {
  const run = useRun();
  const sync = useSync();

  const change = useCallback(
    async (change: AssetChange, kind: AssetKind, assets: WebAsset[]) => {
      if (!assets.length) {
        return null;
      }

      const what = countOrName(
        assets.map((asset) => asset.installedName),
        kinds[kind],
      );

      if (change === "remove") {
        const yes = await confirm({
          title: `Remove ${what}?`,
          description: removalText(assets),
          confirm: "Remove",
          destructive: true,
        });

        if (!yes) {
          return null;
        }
      }

      return run(
        "changeAssets",
        { change, kind, ids: assets.map((asset) => asset.id) },
        {
          pending: `${verbs[change].doing} ${what}…`,
          done: `${verbs[change].done} ${what}`,
        },
      );
    },
    [run],
  );

  const rename = useCallback((asset: WebAsset) => renameRequest.set(asset), []);

  // Only a sync says what an asset clashes with, so one runs first.
  const resolveClash = useCallback(
    async (asset: WebAsset) => {
      const synced = await sync();
      const clash = synced && clashOf(asset, synced.events);
      if (clash) {
        clashRequest.set(clash);
      }
    },
    [sync],
  );

  return { change, rename, resolveClash };
}

export const changeLabels: Record<AssetChange, string> = {
  install: "Install",
  remove: "Remove",
  enable: "Enable",
  disable: "Disable",
};

/** Install leads, removal warns, the rest stay quiet. */
export const changeVariants: Record<
  AssetChange,
  "default" | "destructive" | "outline"
> = {
  install: "default",
  remove: "destructive",
  enable: "outline",
  disable: "outline",
};
