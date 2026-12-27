import type { ComponentType } from "react";
import { IconFishHook, IconNews, IconPlug } from "@tabler/icons-react";
import type { AssetKind } from "@/lib/labels";

/** Each kind's icon, the same as on the BarnDog platform. */
const icons: Record<
  AssetKind,
  ComponentType<{ className?: string; "aria-hidden"?: boolean }>
> = {
  skill: IconNews,
  mcp: IconPlug,
  hook: IconFishHook,
};

export function KindIcon({
  kind,
  className,
}: {
  kind: AssetKind;
  className?: string;
}) {
  const Icon = icons[kind];

  return <Icon aria-hidden className={className} />;
}
