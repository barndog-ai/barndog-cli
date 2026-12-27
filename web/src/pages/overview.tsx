import type { ReactNode } from "react";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { KindIcon } from "@/components/kind-icon";
import { PageHeader } from "@/components/page-header";
import { PageLink } from "@/components/page-link";
import { ErrorState } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { StateBadge } from "@/components/state-badge";
import { NoToolsNotice } from "@/components/no-tools-notice";
import { WorkspaceNotice } from "@/components/workspace-notice";
import { addRequest } from "@/components/add-dialog";
import {
  assetGroup,
  byName,
  kinds,
  kindList,
  needsAttention,
  plural,
  tildePath,
  type AppState,
  type AssetKind,
  type WebAsset,
} from "@/lib/labels";
import type { Output } from "@/lib/api";
import { useAppState, useRoute } from "@/lib/queries";
import { navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

function KindCard({ kind, assets }: { kind: AssetKind; assets: WebAsset[] }) {
  const words = kinds[kind];
  const mine = assets.filter((a) => a.kind === kind);
  const count = (group: string) =>
    mine.filter((a) => assetGroup(a) === group).length;

  const installed = count("installed");
  const attention = mine.filter((a) => needsAttention(a.state)).length;

  return (
    <PageLink
      to={words.path}
      className="group flex flex-col gap-3 rounded-xl border bg-card p-3 sm:gap-6 sm:p-5 transition-colors hover:border-foreground/15 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <KindIcon
            kind={kind}
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <span className="truncate">{words.many}</span>
        </p>
        <ArrowRightIcon className="hidden size-4 shrink-0 text-muted-foreground sm:block transition-transform duration-200 ease-(--ease-out) group-hover:translate-x-0.5" />
      </div>
      <div className="space-y-1">
        <p
          data-numeric
          className="text-2xl font-semibold tracking-tight sm:text-3xl"
        >
          {installed}
        </p>
        <p className="text-sm text-muted-foreground">
          installed
          <span className="hidden sm:inline">
            {count("pending") ? ` · ${count("pending")} pending` : ""}
            {count("disabled") ? ` · ${count("disabled")} disabled` : ""}
            {count("available") ? ` · ${count("available")} available` : ""}
          </span>
        </p>
        {attention ? (
          <p className="text-sm text-warning">
            {plural(attention, "needs", "need")} attention
          </p>
        ) : null}
      </div>
    </PageLink>
  );
}

type Tool = AppState["harnesses"][number];

/** A tool BarnDog still installs for, though nothing of it is on this machine. */
const missing = (tool: Tool) => tool.enabled && !tool.evidence;

/** An asset to deal with before the others, as nothing syncs until then. */
const stopsSync = (asset: WebAsset) => asset.state === "unavailable";

/** What's wrong with an asset, when its state doesn't say it all. */
function troubleText({ invalid, unsetVariables }: WebAsset) {
  return (
    invalid ??
    (unsetVariables?.length ? `needs ${unsetVariables.join(", ")}` : null)
  );
}

type Subscription = Output<"listSets">["subscriptions"][number];

function AttentionList({
  state,
  sets,
}: {
  state: AppState;
  /** The followed sets; undefined until they're known. */
  sets: Subscription[] | undefined;
}) {
  const gone = sets?.filter((set) => set.assetCount === null) ?? [];
  const items = state.assets
    .filter(
      (a) => needsAttention(a.state) || (a.unsetVariables?.length ?? 0) > 0,
    )
    .sort(
      (a, b) =>
        Number(stopsSync(b)) - Number(stopsSync(a)) ||
        byName(a.installedName, b.installedName),
    );

  const tools = state.harnesses.filter(missing);

  if (!items.length && !tools.length && !gone.length) {
    if (!sets) {
      return <Skeleton className="h-12.5 rounded-xl" />;
    }

    return (
      <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5 text-sm">
        <CheckCircle2Icon className="size-4 text-success" />
        <span>Nothing needs your attention.</span>
        <PageLink
          to="/doctor"
          className="ml-auto text-muted-foreground hover:text-foreground hover:underline"
        >
          Run all checks
        </PageLink>
      </div>
    );
  }

  return (
    <ul className="divide-y overflow-hidden rounded-xl border">
      {gone.map(({ origin }) => (
        <li key={origin}>
          <PageLink
            to="/sets"
            className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {origin}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                Set · every sync stops until you unsubscribe
              </span>
            </span>
            <StateBadge state="unavailable" />
          </PageLink>
        </li>
      ))}
      {tools.map((tool) => (
        <li key={tool.id}>
          <PageLink
            to="/tools"
            className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {tool.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                Coding tool · BarnDog still installs for it
              </span>
            </span>
            <span className="text-xs font-medium text-warning">Not found</span>
          </PageLink>
        </li>
      ))}
      {items.slice(0, 8).map((asset) => (
        <li key={asset.id}>
          <PageLink
            to={`${kinds[asset.kind].path}?asset=${asset.id}`}
            className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {asset.installedName}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[kinds[asset.kind].one, troubleText(asset)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            {needsAttention(asset.state) ? (
              <StateBadge state={asset.state} />
            ) : (
              <span className="text-xs font-medium text-warning">
                Missing variables
              </span>
            )}
          </PageLink>
        </li>
      ))}
      {items.length > 8 ? (
        <li className="px-4 py-2.5 text-sm text-muted-foreground">
          And {items.length - 8} more.{" "}
          <PageLink to="/doctor" className="underline">
            See them in Doctor
          </PageLink>
        </li>
      ) : null}
    </ul>
  );
}

function toolStatus(tool: Tool) {
  if (missing(tool)) {
    return "Not found on this machine";
  }

  if (tool.enabled) {
    return "Managed by BarnDog";
  }

  return tool.evidence ? "Found, not managed" : "Not found on this machine";
}

function ToolIcon({ tool }: { tool: Tool }) {
  if (missing(tool)) {
    return <TriangleAlertIcon className="size-4 shrink-0 text-warning" />;
  }

  return tool.enabled ? (
    <CheckCircle2Icon className="size-4 shrink-0 text-success" />
  ) : (
    <CircleDashedIcon className="size-4 shrink-0 text-muted-foreground" />
  );
}

function Tools({ state }: { state: AppState }) {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {state.harnesses.map((h) => (
        <li
          key={h.id}
          className={cn(
            "flex items-center gap-3 rounded-xl border px-4 py-3",
            !h.enabled && "border-dashed",
          )}
        >
          <ToolIcon tool={h} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{h.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {toolStatus(h)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function OverviewPage() {
  const state = useAppState();
  const sets = useRoute("listSets", {});

  if (state.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-40 rounded-xl" />
      </div>
    );
  }

  if (state.isError) {
    return (
      <ErrorState error={state.error} retry={() => void state.refetch()} />
    );
  }

  const data = state.data;
  const { workspace } = data;
  const source =
    workspace.mode === "local"
      ? "Your assets live in your local folder on this machine."
      : `Your assets come from ${workspace.label ?? (workspace.mode === "git" ? "a Git repo" : "BarnDog Cloud")}${
          workspace.localFolder
            ? `, plus your local folder ${tildePath(workspace.localFolder, data.home)}`
            : ""
        }.`;

  const empty = !data.assets.some((a) => a.state !== "available");

  return (
    <div className="space-y-8">
      <PageHeader title="Overview" description={source} />

      <WorkspaceNotice state={data} />
      <NoToolsNotice state={data} />

      {data.moving.length ? (
        <Notice
          title={`${plural(data.moving.length, "asset")} moving to the shared workspace`}
        >
          {data.moving.map((m) => `${m.name} → ${m.to}`).join(", ")}. Sync
          finishes each move once its shared copy exists.
        </Notice>
      ) : null}

      {empty ? (
        <div className="rounded-xl border border-dashed p-6">
          <p className="text-sm font-medium">Nothing installed yet</p>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Add Skills, MCP servers or Hooks, or take over the ones your coding
            tools already have.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => addRequest.set("skill")}>
              <PlusIcon data-icon="inline-start" />
              Add Skills
            </Button>
            <Button variant="outline" onClick={() => navigate("/adopt")}>
              Adopt from your coding tools
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {kindList.map((kind) => (
          <KindCard key={kind} kind={kind} assets={data.assets} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Section title="Needs attention">
          <AttentionList
            state={data}
            sets={sets.isPending ? undefined : (sets.data?.subscriptions ?? [])}
          />
        </Section>
        <Section
          title="Coding tools"
          action={
            <PageLink
              to="/tools"
              className="text-sm text-muted-foreground hover:text-foreground hover:underline"
            >
              Manage
            </PageLink>
          }
        >
          <Tools state={data} />
        </Section>
      </div>
    </div>
  );
}
