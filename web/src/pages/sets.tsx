import { useMemo, useState } from "react";
import { EllipsisIcon, LayersIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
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
import { BusyButton } from "@/components/busy-button";
import { Choice } from "@/components/choice";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Paginator } from "@/components/paginator";
import { RequestDialog } from "@/components/request-dialog";
import { SearchInput } from "@/components/search-input";
import { CopyCommand } from "@/components/copy-command";
import { useDialogRun, useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { byName, kinds, plural, scopeTypes, states } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { pageSizes, usePaging } from "@/lib/use-paging";
import { useStepTitle } from "@/lib/use-step-title";
import { cn } from "@/lib/utils";

type SetsList = Output<"listSets">;

type Scope = SetsList["available"][number];

type Subscription = SetsList["subscriptions"][number];

type Mode = Subscription["mode"];

const modeLabels: Record<Mode, string> = {
  recommended: "Recommended",
  optional: "Optional only",
  all: "Everything",
};

/** The kind of set to show and filter by; the local folder is one of its own. */
const setKind = (scope: Scope) =>
  scope.origin === "local" ? "local" : scope.type;

/** The scope a subscription names, when the developer can still see it. */
const scopeOf = (list: SetsList, subscription: Subscription) =>
  list.available.find(
    (s) => s.id === subscription.scope.id && s.type === subscription.scope.type,
  );

/* ---------- Choose assets ---------- */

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
  const state = useAppState();
  const { busy, submit } = useDialogRun(onDone);
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());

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

  const { assets } = preview.data;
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

  const selected = new Set(preview.data.selectedAssetIds);
  const stateOf = new Map(state.data?.assets.map((a) => [a.id, a.state]));
  const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = assets
    .filter((a) =>
      terms.every((t) =>
        `${a.name} ${kinds[a.kind].one}`.toLowerCase().includes(t),
      ),
    )
    .sort((a, b) => byName(a.name, b.name));

  const toggle = (id: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });

  const count = plural(chosen.size, "asset");
  const install = () =>
    void submit(
      "installSetAssets",
      { origin, assetIds: [...chosen] },
      {
        pending: `Installing ${count}…`,
        done: `Installed ${count} from ${origin}`,
      },
    );

  return (
    <>
      <div className="min-w-0 space-y-2">
        {assets.length > 7 ? (
          <SearchInput
            value={filter}
            onChange={setFilter}
            placeholder={`Filter ${assets.length} assets…`}
            shortcut={false}
          />
        ) : null}
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
          {visible.map((asset) => {
            const id = `set-asset-${asset.id}`;
            const already = selected.has(asset.id);
            const known = stateOf.get(asset.id) ?? "installed";

            return (
              <li key={asset.id}>
                <label
                  htmlFor={id}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5",
                    already ? "" : "cursor-pointer hover:bg-muted/40",
                  )}
                >
                  <Checkbox
                    id={id}
                    checked={already || chosen.has(asset.id)}
                    disabled={already}
                    onCheckedChange={(on) => toggle(asset.id, on === true)}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {asset.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {kinds[asset.kind].one}
                    {already ? ` · ${states[known].label}` : ""}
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
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <BusyButton busy={busy} onClick={install} disabled={!chosen.size}>
          Install {chosen.size ? count : "assets"}
        </BusyButton>
      </DialogFooter>
    </>
  );
}

/* ---------- Subscribe ---------- */

type InstallChoice = Mode | "custom";

/** What each choice installs; `custom` picks assets one by one instead. */
const choices: Record<InstallChoice, { title: string; detail: string }> = {
  recommended: {
    title: "Recommended only",
    detail: "What the set's maintainers recommend to everyone.",
  },
  all: {
    title: "Everything",
    detail: "Every asset the set shares, optional ones too.",
  },
  optional: {
    title: "Optional only",
    detail: "What the set shares without recommending it.",
  },
  custom: {
    title: "Choose assets",
    detail: "Pick assets one by one, without subscribing.",
  },
};

/** Optional only is offered as in the CLI's prompt: not at all, unless it's the choice now. */
function offeredChoices(current: Mode | undefined): InstallChoice[] {
  if (!current) {
    return ["recommended", "all", "custom"];
  }

  return current === "optional"
    ? ["recommended", "all", "optional"]
    : ["recommended", "all"];
}

function submitLabel(choice: InstallChoice, changing: boolean) {
  if (choice === "custom") {
    return "Choose assets…";
  }

  return changing ? "Save" : "Subscribe";
}

/** A set to subscribe to, or whose subscription's contents to change. */
type SubscribeRequest = {
  scope: Scope;
  /** What an existing subscription includes now. */
  current?: Mode;
};

function SubscribeForm({
  request: { scope, current },
  onDone,
}: {
  request: SubscribeRequest;
  onDone: () => void;
}) {
  const { origin } = scope;
  const { busy, submit } = useDialogRun(onDone);
  const [choice, setChoice] = useState<InstallChoice>(current ?? "recommended");
  const [picking, setPicking] = useState(false);
  const title = useStepTitle(picking);

  const subscribe = () => {
    if (choice === "custom") {
      setPicking(true);

      return;
    }

    void submit(
      "installSet",
      { origin, mode: choice },
      {
        pending: `${current ? "Updating" : "Subscribing to"} ${origin}…`,
        done: current ? `Updated ${origin}` : `Subscribed to ${origin}`,
      },
    );
  };

  if (picking) {
    return (
      <>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">
            Choose assets from {scope.name}
          </DialogTitle>
          <DialogDescription>
            Install some of what {origin} shares, without subscribing.
          </DialogDescription>
        </DialogHeader>
        <PickAssets
          origin={origin}
          onDone={onDone}
          onBack={() => setPicking(false)}
        />
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1} className="outline-none">
          {current
            ? `Change what ${scope.name} includes`
            : `Subscribe to ${scope.name}`}
        </DialogTitle>
        <DialogDescription>
          A subscription installs what this set shares now, and what it adds
          later.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={choice}
        onValueChange={(value) => setChoice(value as InstallChoice)}
      >
        {offeredChoices(current).map((value) => (
          <Choice
            key={value}
            id={`set-${value}`}
            value={value}
            current={choice}
            {...choices[value]}
          />
        ))}
      </RadioGroup>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <BusyButton
          busy={busy}
          onClick={subscribe}
          disabled={choice === current}
        >
          {submitLabel(choice, Boolean(current))}
        </BusyButton>
      </DialogFooter>
    </>
  );
}

/* ---------- Subscribed ---------- */

/** Why a subscription installs nothing now, in the CLI's words. */
const emptyHint = (origin: string) =>
  origin === "local"
    ? "Nothing to install now. Assets you add to local install automatically."
    : "Nothing in the set to install right now.";

function SubscriptionRow({
  scope,
  subscription,
  onChangeMode,
}: {
  /** Missing once the developer can't see the set any more. */
  scope: Scope | undefined;
  subscription: Subscription;
  onChangeMode: (request: SubscribeRequest) => void;
}) {
  const run = useRun();
  const { origin, enabled, mode, assetCount } = subscription;
  const name = scope?.name ?? "No longer available to you";
  const empty = enabled && assetCount === 0;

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
          className={cn(
            "truncate text-sm",
            scope ? "font-medium" : "text-muted-foreground",
          )}
        >
          {name}
        </p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {origin}
        </p>
        {empty ? (
          <p className="text-xs text-pretty text-muted-foreground">
            {emptyHint(origin)}
          </p>
        ) : null}
      </div>
      <span className="hidden text-sm text-muted-foreground sm:inline">
        {modeLabels[mode]}
      </span>
      {enabled ? null : <Badge variant="outline">Paused</Badge>}
      {empty ? <Badge variant="outline">Empty</Badge> : null}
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
            <>
              <DropdownMenuItem
                onClick={() => onChangeMode({ scope, current: mode })}
              >
                Change what it includes…
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => change(enabled ? "disable" : "enable")}
              >
                {enabled ? "Pause" : "Resume"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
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

export function SetsPage() {
  const sets = useRoute("listSets", {});
  const state = useAppState();
  const [query, setQuery] = useQueryParam("q", "");
  const [type, setType] = useQueryParam("type", "any");
  const { toFirstPage, pageOf } = usePaging();
  const [subscribing, setSubscribing] = useState<SubscribeRequest | null>(null);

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
      .filter((s) => type === "any" || setKind(s) === type)
      .filter((s) =>
        terms.every((t) => `${s.origin} ${s.name}`.toLowerCase().includes(t)),
      )
      .sort((a, b) => byName(a.name, b.name));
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
    list.available.every((s) => s.origin === "local")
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

  const types = [...new Set(list.available.map(setKind))];
  const { rows, paging } = pageOf(available);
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
                  scope={scopeOf(list, subscription)}
                  subscription={subscription}
                  onChangeMode={setSubscribing}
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
                  toFirstPage();
                }}
                placeholder="Search sets…"
                className="flex-1 sm:w-64"
              />
              {types.length > 1 ? (
                <Select
                  value={type}
                  onValueChange={(value) => {
                    setType(typeof value === "string" ? value : "any");
                    toFirstPage();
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
          {rows.length ? (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {rows.map((scope) => (
                <li
                  key={`${scope.type}/${scope.id}`}
                  className="flex items-center gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{scope.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {scopeTypes[setKind(scope)] ?? scope.type} ·{" "}
                      <span className="font-mono">{scope.origin}</span>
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
          {available.length > pageSizes[0] ? (
            <Paginator {...paging} noun="sets" />
          ) : null}
        </section>
      </div>
      <RequestDialog
        request={subscribing}
        onClose={() => setSubscribing(null)}
        className="sm:max-w-lg"
      >
        {(request) => (
          <SubscribeForm
            request={request}
            onDone={() => setSubscribing(null)}
          />
        )}
      </RequestDialog>
    </>
  );
}
