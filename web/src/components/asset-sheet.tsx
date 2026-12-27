/** Everything about one asset, and every change that applies to it, in a side panel. */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DetailsSkeleton, Facts, Section } from "./details";
import { HookDetails } from "./hook-details";
import { ErrorState } from "./load-state";
import { McpDetails } from "./mcp-details";
import { Message } from "./message";
import { StateBadge } from "./state-badge";
import { useSync } from "@/lib/actions";
import {
  canRename,
  changeLabels,
  changesFor,
  changeVariants,
  useAssetActions,
} from "@/lib/asset-actions";
import {
  harnessShort,
  kinds,
  states,
  tildePath,
  type AssetState,
  type WebAsset,
} from "@/lib/labels";
import { useRoute } from "@/lib/queries";
import { useLast } from "@/lib/use-last";

export function AssetSheet({
  asset,
  onClose,
  ...context
}: {
  asset: WebAsset | null;
  home: string;
  /** The workspace couldn't be read, so an asset's origin may be unknown. */
  offline: boolean;
  onClose: () => void;
}) {
  const shown = useLast(asset);

  return (
    <Sheet open={asset !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 duration-300 ease-(--ease-drawer) data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {shown ? <SheetBody key={shown.id} asset={shown} {...context} /> : null}
      </SheetContent>
    </Sheet>
  );
}

/** States the next sync settles, by installing, updating or removing it. */
const awaitsSync: ReadonlySet<AssetState> = new Set([
  "pending",
  "outdated",
  "removing",
]);

function toolsText({ state, harnesses }: WebAsset) {
  if (harnesses.length) {
    return harnesses.map((h) => harnessShort[h]).join(", ");
  }

  if (state === "disabled") {
    return "None while it's disabled";
  }

  return state === "pending" ? "None yet" : "None";
}

function originText({ origin, state }: WebAsset, offline: boolean) {
  if (origin !== "—") {
    return <span className="font-mono">{origin}</span>;
  }

  if (offline) {
    return "Unknown until the workspace can be read";
  }

  return state === "unavailable"
    ? "No longer in your workspace"
    : "No longer selected";
}

/** What there is to say about an asset, or what's wrong when nothing describes it. */
function descriptionText({ description, state }: WebAsset) {
  return (
    description ||
    (state === "unavailable" || state === "invalid"
      ? states[state].help
      : "No description.")
  );
}

/** Why sync skips an asset. */
function InvalidFiles({ asset, why }: { asset: WebAsset; why: string }) {
  return (
    <Section title="What's wrong">
      <p className="text-sm">
        <Message text={why} />
      </p>
      {asset.harnesses.length ? (
        <p className="text-sm text-muted-foreground">
          The version you have stays installed.
        </p>
      ) : null}
    </Section>
  );
}

/** Where an asset comes from and, once it's selected, what of it is on this machine. */
function placeRows(asset: WebAsset, offline: boolean) {
  const rows: [string, ReactNode][] = [];
  if (asset.installedName !== asset.name) {
    rows.push([
      "Published as",
      <span className="font-mono">{asset.name}</span>,
    ]);
  }

  rows.push(["Origin", originText(asset, offline)]);

  if (asset.via.length) {
    rows.push(["Selected by", asset.via.join(", ")]);
  }

  if (asset.state !== "available") {
    rows.push(["Coding tools", toolsText(asset)]);
  }

  return rows;
}

function SheetBody({
  asset,
  home,
  offline,
}: {
  asset: WebAsset;
  home: string;
  offline: boolean;
}) {
  const sync = useSync();
  const { change, rename } = useAssetActions();
  const known = asset.origin !== "—";
  const Details = asset.kind === "mcp" ? McpDetails : PackageSection;

  return (
    <>
      <SheetHeader className="gap-2 border-b p-5 pr-12">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>{kinds[asset.kind].one}</span>
          <span aria-hidden>·</span>
          <StateBadge state={asset.state} />
        </div>
        <SheetTitle className="text-lg break-all">
          {asset.installedName}
        </SheetTitle>
        <SheetDescription className="text-pretty">
          {descriptionText(asset)}
        </SheetDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          {awaitsSync.has(asset.state) ? (
            <Button size="sm" onClick={() => void sync()}>
              Sync now
            </Button>
          ) : null}
          {changesFor(asset).map((c) => (
            <Button
              key={c}
              size="sm"
              variant={changeVariants[c]}
              onClick={() => void change(c, asset.kind, [asset])}
            >
              {changeLabels[c]}
            </Button>
          ))}
          {canRename(asset) ? (
            <Button size="sm" variant="outline" onClick={() => rename(asset)}>
              Rename
            </Button>
          ) : null}
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        {asset.invalid ? (
          <InvalidFiles asset={asset} why={asset.invalid} />
        ) : null}
        <Section
          title={
            asset.state === "available"
              ? "In your workspace"
              : "On this machine"
          }
        >
          <Facts rows={placeRows(asset, offline)} />
          {asset.paths.length ? (
            <ul className="mt-3 space-y-1 rounded-lg border bg-muted/30 p-3 font-mono text-xs">
              {asset.paths.map((path) => (
                <li key={path} className="break-all">
                  {tildePath(path, home)}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
        {known && !asset.invalid ? <Details asset={asset} /> : null}
      </div>
    </>
  );
}

function PackageSection({ asset }: { asset: WebAsset }) {
  const details = useRoute("showPackage", {
    kind: asset.kind === "hook" ? "hook" : "skill",
    name: asset.name,
    origin: asset.origin,
  });

  if (details.isPending) {
    return <DetailsSkeleton />;
  }

  if (details.isError) {
    return (
      <ErrorState error={details.error} retry={() => void details.refetch()} />
    );
  }

  const { version } = details.data;
  const facts = (
    <Facts
      rows={[
        [
          "Version",
          <span className="font-mono">
            {typeof version === "number"
              ? `v${version}`
              : String(version).slice(0, 12)}
          </span>,
        ],
      ]}
    />
  );

  return asset.kind === "hook" ? (
    <HookDetails asset={asset} details={details.data} version={facts} />
  ) : (
    <Section title="Published version">{facts}</Section>
  );
}
