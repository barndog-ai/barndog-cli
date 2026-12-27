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
import { CodeBlock, DetailsSkeleton, Facts, Section } from "./details";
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
  type AssetChange,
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

/** Values as the terminal shows them, all in one font. */
const mono = (text: string) => (
  <span className="font-mono text-xs break-words">{text}</span>
);

/** What selects an asset: sets, by name, or the person's own pick. */
const selectedBy = (via: readonly string[]) =>
  via.map((by) => (by === "individual" ? "you" : `${by} set`)).join(", ");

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
    return mono(origin);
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
    rows.push(
      ["Original name", mono(asset.name)],
      ["Name on this machine", mono(asset.installedName)],
    );
  }

  rows.push(["Origin", originText(asset, offline)]);

  if (asset.via.length) {
    rows.push(["Selected by", mono(selectedBy(asset.via))]);
  }

  if (asset.state !== "available") {
    rows.push(["Coding tools", mono(toolsText(asset))]);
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
  const { change, rename, resolveClash } = useAssetActions();
  const known = asset.origin !== "—" && !asset.invalid;
  const changes = changesFor(asset);

  const changeButton = (c: AssetChange) => (
    <Button
      key={c}
      size="sm"
      variant={changeVariants[c]}
      onClick={() => void change(c, asset.kind, [asset])}
    >
      {changeLabels[c]}
    </Button>
  );

  return (
    <>
      <SheetHeader className="gap-2 border-b p-5 pr-12">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>{kinds[asset.kind].one}</span>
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
          {asset.state === "clash" ? (
            <Button size="sm" onClick={() => void resolveClash(asset)}>
              Choose which to keep
            </Button>
          ) : null}
          {changes.filter((c) => c !== "remove").map(changeButton)}
          {canRename(asset) ? (
            <Button size="sm" variant="outline" onClick={() => rename(asset)}>
              Rename
            </Button>
          ) : null}
          {changes.filter((c) => c === "remove").map(changeButton)}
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
          {known && asset.kind !== "mcp" ? (
            <PackageFacts asset={asset} rows={placeRows(asset, offline)} />
          ) : (
            <Facts rows={placeRows(asset, offline)} />
          )}
          {asset.paths.length ? (
            <CodeBlock>
              <ul className="space-y-1">
                {asset.paths.map((path) => (
                  <li key={path}>{tildePath(path, home)}</li>
                ))}
              </ul>
            </CodeBlock>
          ) : null}
        </Section>
        {known && asset.kind === "mcp" ? <McpDetails asset={asset} /> : null}
        {known && asset.kind === "hook" ? <HookSection asset={asset} /> : null}
      </div>
    </>
  );
}

/** One Skill's or Hook's published version; both sections below read the same. */
const usePackage = (asset: WebAsset) =>
  useRoute("showPackage", {
    kind: asset.kind === "hook" ? "hook" : "skill",
    name: asset.name,
    origin: asset.origin,
  });

/** A published number, or the start of the Git object a repository has instead. */
const versionText = (version: unknown) =>
  typeof version === "number" ? `v${version}` : String(version).slice(0, 12);

/** The asset's facts and its version, whose row is there while it loads. */
function PackageFacts({
  asset,
  rows,
}: {
  asset: WebAsset;
  rows: [string, ReactNode][];
}) {
  const { data, isError } = usePackage(asset);
  const unknown = isError ? "Couldn't be read" : "Loading";

  return (
    <Facts
      rows={[
        ...rows,
        ["Version", mono(data ? versionText(data.version) : unknown)],
      ]}
    />
  );
}

function HookSection({ asset }: { asset: WebAsset }) {
  const details = usePackage(asset);

  if (details.isPending) {
    return <DetailsSkeleton />;
  }

  if (details.isError) {
    return (
      <ErrorState error={details.error} retry={() => void details.refetch()} />
    );
  }

  return <HookDetails asset={asset} details={details.data} />;
}
