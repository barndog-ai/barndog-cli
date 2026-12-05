/** The changes a list or a detail panel can make to assets, each confirmed where it removes something. */
import { useCallback } from "react";
import { useRun } from "./actions";
import { kinds, plural, type AssetKind, type WebAsset } from "./labels";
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
    default:
      return asset.origin === "—" ? [] : ["disable", "remove"];
  }
}

export function useAssetActions() {
  const run = useRun();

  const change = useCallback(
    async (change: AssetChange, kind: AssetKind, assets: WebAsset[]) => {
      if (!assets.length) {
        return null;
      }

      const what =
        assets.length === 1
          ? (assets[0]?.installedName ?? "")
          : plural(assets.length, kinds[kind].one, kinds[kind].many);

      if (change === "remove") {
        const yes = await confirm({
          title: `Remove ${what}?`,
          description: `BarnDog takes ${assets.length === 1 ? "it" : "them"} out of your coding tools and stops installing ${assets.length === 1 ? "it" : "them"} on this machine, even when a set you follow includes ${assets.length === 1 ? "it" : "them"}. You can install ${assets.length === 1 ? "it" : "them"} again later.`,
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

  return { change, rename };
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
