import { useMemo, useState } from "react";
import { EllipsisIcon, LayersIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RadioGroup } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Choice } from "@/components/choice";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Paginator } from "@/components/paginator";
import { SearchInput } from "@/components/search-input";
import { CopyCommand } from "@/components/copy-command";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { kinds, originLabel, plural, scopeTypes } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";

type SetsList = Output<"listSets">;

type Scope = SetsList["available"][number];

type Subscription = SetsList["subscriptions"][number];

type Mode = Subscription["mode"];

const modeLabels: Record<Mode, string> = {
  recommended: "Recommended",
  optional: "Optional only",
  all: "Everything",
};

/** The scope a subscription names, when the developer can still see it. */
const scopeOf = (list: SetsList, subscription: Subscription) =>
  list.available.find(
    (s) => s.id === subscription.scope.id && s.type === subscription.scope.type,
  );

/* ---------- Subscribe ---------- */

type InstallChoice = "recommended" | "all" | "custom";

function PickAssets({
  origin,
  onDone,
  onBack,
}: {
  origin: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const preview = useRoute("previewSet", { origin });
  const run = useRun();
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);

  if (preview.isPending) {
    return (
      <div className="space-y-2 py-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
    );
  }

  if (preview.isError) {
    return (
      <ErrorState error={preview.error} retry={() => void preview.refetch()} />
    );
  }

  const { assets, selectedAssetIds } = preview.data;
  const picked = chosen ?? new Set(selectedAssetIds);
  const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = assets.filter((a) =>
    terms.every((t) =>
      `${a.name} ${kinds[a.kind].one}`.toLowerCase().includes(t),
    ),
  );

  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) {
      next.add(id);
    } else {
      next.delete(id);
    }

    setChosen(next);
  };

  const install = async () => {
    setBusy(true);
    const done = await run(
      "installSetAssets",
      { origin, assetIds: [...picked] },
      {
        pending: `Installing ${plural(picked.size, "asset")}…`,
        done: `Installed ${plural(picked.size, "asset")} from ${origin}`,
      },
    );

    setBusy(false);
    if (done) {
      onDone();
    }
  };

  if (!assets.length) {
    return (
      <>
        <p className="py-6 text-center text-sm text-muted-foreground">
          {origin} hasn't published any assets yet.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <div className="space-y-2">
        {assets.length > 7 ? (
          <SearchInput
            value={filter}
            onChange={setFilter}
            placeholder="Filter assets…"
            shortcut={false}
          />
        ) : null}
        <ul className="max-h-72 divide-y overflow-y-auto overscroll-contain rounded-lg border">
          {visible.map((asset) => {
            const id = `set-asset-${asset.id}`;

            return (
              <li key={asset.id}>
                <label
                  htmlFor={id}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/40"
                >
                  <Checkbox
                    id={id}
                    checked={picked.has(asset.id)}
                    onCheckedChange={(on) => toggle(asset.id, on === true)}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {asset.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {kinds[asset.kind].one}
                  </span>
                </label>
              </li>
            );
          })}
          {!visible.length ? (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing matches “{filter}”.
            </li>
          ) : null}
        </ul>
        <p className="text-xs text-pretty text-muted-foreground">
          Assets you pick are installed on their own: assets {origin} adds later
          aren't installed.
        </p>
      </div>
      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button onClick={() => void install()} disabled={busy || !picked.size}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          Install {plural(picked.size, "asset")}
        </Button>
      </DialogFooter>
    </>
  );
}

function submitLabel(choice: InstallChoice, changing: boolean) {
  if (choice === "custom") {
    return "Choose assets…";
  }

  return changing ? "Save" : "Subscribe";
}

function SubscribeDialog({
  scope,
  current,
  onClose,
}: {
  scope: Scope | null;
  /** Set when changing what an existing subscription includes. */
  current?: Mode;
  onClose: () => void;
}) {
  const run = useRun();
  const [choice, setChoice] = useState<InstallChoice>(
    current === "all" ? "all" : "recommended",
  );

  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const origin = scope ? originLabel(scope) : "";

  const subscribe = async () => {
    if (choice === "custom") {
      setPicking(true);

      return;
    }

    setBusy(true);
    const done = await run(
      "installSet",
      { origin, mode: choice },
      {
        pending: `Subscribing to ${origin}…`,
        done: current ? `Updated ${origin}` : `Subscribed to ${origin}`,
      },
    );

    setBusy(false);
    if (done) {
      onClose();
    }
  };

  return (
    <Dialog
      open={scope !== null}
      onOpenChange={(open) => {
        if (!open) {
          setPicking(false);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {current
              ? `Change what ${scope?.name} includes`
              : `Subscribe to ${scope?.name}`}
          </DialogTitle>
          <DialogDescription>
            {picking
              ? `Choose assets from ${origin}.`
              : "A subscription installs what this set shares now, and what it adds later."}
          </DialogDescription>
        </DialogHeader>
        {picking ? (
          <PickAssets
            origin={origin}
            onDone={onClose}
            onBack={() => setPicking(false)}
          />
        ) : (
          <>
            <RadioGroup
              value={choice}
              onValueChange={(value) =>
                setChoice(
                  value === "all" || value === "custom" ? value : "recommended",
                )
              }
            >
              <Choice
                id="set-recommended"
                value="recommended"
                current={choice}
                title="Recommended only"
                detail="What the set's maintainers recommend to everyone."
              />
              <Choice
                id="set-all"
                value="all"
                current={choice}
                title="Everything"
                detail="Every asset the set shares, optional ones too."
              />
              {current ? null : (
                <Choice
                  id="set-custom"
                  value="custom"
                  current={choice}
                  title="Choose assets"
                  detail="Pick assets one by one, without subscribing."
                />
              )}
            </RadioGroup>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void subscribe()} disabled={busy}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                {submitLabel(choice, Boolean(current))}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Subscribed ---------- */

function SubscriptionRow({
  list,
  subscription,
  onChangeMode,
}: {
  list: SetsList;
  subscription: Subscription;
  onChangeMode: (scope: Scope, mode: Mode) => void;
}) {
  const run = useRun();
  const scope = scopeOf(list, subscription);
  const origin = scope
    ? originLabel(scope)
    : `${subscription.scope.type}/${subscription.scope.id}`;

  const name = scope?.name ?? "No longer available to you";

  const change = (change: "enable" | "disable") =>
    void run(
      "changeSet",
      { change, origin },
      {
        pending:
          change === "enable" ? `Resuming ${origin}…` : `Pausing ${origin}…`,
        done: change === "enable" ? `Resumed ${origin}` : `Paused ${origin}`,
      },
    );

  const unsubscribe = async () => {
    const yes = await confirm({
      title: `Unsubscribe from ${scope?.name ?? origin}?`,
      description:
        "BarnDog removes the assets this set installed, unless you installed them on their own or another subscription supplies them.",
      confirm: "Unsubscribe",
      destructive: true,
    });

    if (yes) {
      await run(
        "changeSet",
        { change: "remove", origin },
        {
          pending: `Unsubscribing from ${origin}…`,
          done: `Unsubscribed from ${origin}`,
        },
      );
    }
  };

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p
          className={
            scope
              ? "truncate text-sm font-medium"
              : "truncate text-sm text-muted-foreground"
          }
        >
          {name}
        </p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {origin}
        </p>
      </div>
      <span className="hidden text-sm text-muted-foreground sm:inline">
        {modeLabels[subscription.mode]}
      </span>
      {subscription.enabled ? null : <Badge variant="outline">Paused</Badge>}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${origin}`}
              className="text-muted-foreground"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {scope ? (
            <DropdownMenuItem
              onClick={() => onChangeMode(scope, subscription.mode)}
            >
              Change what it includes…
            </DropdownMenuItem>
          ) : null}
          {subscription.enabled ? (
            <DropdownMenuItem onClick={() => change("disable")}>
              Pause
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => change("enable")}>
              Resume
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => void unsubscribe()}
          >
            Unsubscribe…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/* ---------- Page ---------- */

const PAGE_SIZE = 20;

export function SetsPage() {
  const sets = useRoute("listSets", {});
  const state = useAppState();
  const [query, setQuery] = useQueryParam("q", "");
  const [type, setType] = useQueryParam("type", "any");
  const [pageText, setPage] = useQueryParam("page", "1");
  const [rowsText, setRows] = useQueryParam("rows", String(PAGE_SIZE));
  const [subscribing, setSubscribing] = useState<{
    scope: Scope;
    current?: Mode;
  } | null>(null);

  const rows = Number(rowsText) || PAGE_SIZE;
  const page = Math.max(1, Number(pageText) || 1);

  const available = useMemo(() => {
    if (!sets.data) {
      return [];
    }

    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

    return sets.data.available
      .filter(
        (s) =>
          !sets.data.subscriptions.some(
            (sub) => sub.scope.id === s.id && sub.scope.type === s.type,
          ),
      )
      .filter((s) => type === "any" || s.type === type)
      .filter((s) =>
        terms.every((t) =>
          `${originLabel(s)} ${s.name}`.toLowerCase().includes(t),
        ),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sets.data, query, type]);

  const header = (
    <PageHeader
      title="Sets"
      description="Subscribe to what your organization, a team or a repository shares. A subscription also installs what the set adds later."
    />
  );

  if (sets.isPending) {
    return (
      <>
        {header}
        <TableSkeleton rows={6} />
      </>
    );
  }

  if (sets.isError) {
    return (
      <>
        {header}
        <ErrorState error={sets.error} retry={() => void sets.refetch()} />
      </>
    );
  }

  const list = sets.data;

  if (
    state.data?.workspace.mode === "local" ||
    list.available.every((s) => originLabel(s) === "local")
  ) {
    return (
      <>
        {header}
        <EmptyState
          icon={<LayersIcon />}
          title="Your local folder is your only set"
        >
          Connect a Git repository or a BarnDog server to subscribe to what your
          organization and teams share.
          <CopyCommand
            command="barndog init"
            className="mx-auto mt-3 max-w-56 text-left"
          />
        </EmptyState>
      </>
    );
  }

  const types = [...new Set(list.available.map((s) => s.type))];
  const lastPage = Math.max(1, Math.ceil(available.length / rows));
  const current = Math.min(page, lastPage);
  const shown = available.slice((current - 1) * rows, current * rows);
  const missing = list.diagnostics.filter(
    (d) => d.type === "missing-scope",
  ).length;

  return (
    <>
      {header}
      <div className="space-y-8">
        {missing ? (
          <Notice
            tone="warning"
            title={`${plural(missing, "subscription")} no longer available`}
          >
            You may have left a team, or the set was deleted. Unsubscribe to
            clean it up.
          </Notice>
        ) : null}

        <section className="space-y-3">
          <h2 className="text-sm font-medium">
            Subscribed{" "}
            <span className="font-normal text-muted-foreground">
              {list.subscriptions.length}
            </span>
          </h2>
          {list.subscriptions.length ? (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {list.subscriptions.map((subscription) => (
                <SubscriptionRow
                  key={`${subscription.scope.type}/${subscription.scope.id}`}
                  list={list}
                  subscription={subscription}
                  onChangeMode={(scope, mode) =>
                    setSubscribing({ scope, current: mode })
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              No subscriptions yet. Subscribe to a set below.
            </p>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium">
              Available{" "}
              <span className="font-normal text-muted-foreground">
                {available.length}
              </span>
            </h2>
            <div className="flex w-full gap-2 sm:w-auto">
              <SearchInput
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setPage("1");
                }}
                placeholder="Search sets…"
                className="flex-1 sm:w-64"
              />
              {types.length > 1 ? (
                <Select
                  value={type}
                  onValueChange={(value) => {
                    setType(typeof value === "string" ? value : "any");
                    setPage("1");
                  }}
                >
                  <SelectTrigger className="w-36" aria-label="Kind of set">
                    <SelectValue>
                      {type === "any"
                        ? "All kinds"
                        : (scopeTypes[type] ?? type)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">All kinds</SelectItem>
                    {types.map((t) => (
                      <SelectItem key={t} value={t}>
                        {scopeTypes[t] ?? t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
          </div>
          {shown.length ? (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {shown.map((scope) => (
                <li
                  key={`${scope.type}/${scope.id}`}
                  className="flex items-center gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{scope.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {scopeTypes[scope.type] ?? scope.type} ·{" "}
                      <span className="font-mono">{originLabel(scope)}</span>
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSubscribing({ scope })}
                  >
                    Subscribe…
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              {query || type !== "any"
                ? "No sets match your search."
                : "You're subscribed to every set you can see."}
            </p>
          )}
          {available.length > PAGE_SIZE ? (
            <Paginator
              page={current}
              pageSize={rows}
              total={available.length}
              noun="sets"
              onPage={(next) => setPage(String(next))}
              onPageSize={(size) => {
                setRows(String(size));
                setPage("1");
              }}
            />
          ) : null}
        </section>
      </div>
      <SubscribeDialog
        key={
          subscribing
            ? `${subscribing.scope.id}-${subscribing.current ?? "new"}`
            : "none"
        }
        scope={subscribing?.scope ?? null}
        current={subscribing?.current}
        onClose={() => setSubscribing(null)}
      />
    </>
  );
}
