import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsUpDownIcon,
  MoreHorizontalIcon,
  PackageOpenIcon,
  PlusIcon,
  SearchXIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FilterMenu, type FilterOption } from "@/components/filter-menu";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { PageHeader } from "@/components/page-header";
import { Paginator, pageSizes } from "@/components/paginator";
import { SearchInput } from "@/components/search-input";
import { StateBadge } from "@/components/state-badge";
import { AssetSheet } from "@/components/asset-sheet";
import { addRequest } from "@/components/add-dialog";
import { UpdateImportedButton } from "@/components/update-imported";
import { Notice } from "@/components/notice";
import {
  changeLabels,
  changesFor,
  useAssetActions,
  type AssetChange,
} from "@/lib/asset-actions";
import {
  harnessShort,
  kinds,
  needsAttention,
  stateGroup,
  states,
  type AssetKind,
  type StateGroup,
  type WebAsset,
} from "@/lib/labels";
import { useAppState } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { cn } from "@/lib/utils";

type SortKey = "name" | "state" | "origin";

/** "119 installed and 1 disabled", leaving out what there's none of. */
function summaryLine(counts: Partial<Record<string, number>>) {
  const parts = [
    counts.installed ? `${counts.installed} installed` : null,
    counts.disabled ? `${counts.disabled} disabled` : null,
    counts.available ? `${counts.available} available to install` : null,
  ].filter((part) => part !== null);

  if (!parts.length) {
    return undefined;
  }

  const last = parts.pop();

  return `${parts.length ? `${parts.join(", ")} and ` : ""}${last}.`;
}

const stateOrder = Object.keys(states);

/** Natural order, so `helper-9` comes before `helper-10`. */
const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
}).compare;

const sorters: Record<SortKey, (a: WebAsset, b: WebAsset) => number> = {
  name: (a, b) => byName(a.installedName, b.installedName),
  state: (a, b) =>
    stateOrder.indexOf(a.state) - stateOrder.indexOf(b.state) ||
    byName(a.installedName, b.installedName),
  origin: (a, b) =>
    byName(a.origin, b.origin) || byName(a.installedName, b.installedName),
};

const tabs: { value: StateGroup | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "installed", label: "Installed" },
  { value: "disabled", label: "Disabled" },
  { value: "available", label: "Available" },
  { value: "attention", label: "Needs attention" },
];

function inGroup(asset: WebAsset, group: StateGroup | "all") {
  if (group === "all") {
    return true;
  }

  return group === "attention"
    ? needsAttention(asset.state)
    : stateGroup(asset.state) === group;
}

function matches(asset: WebAsset, query: string) {
  if (!query) {
    return true;
  }

  const haystack =
    `${asset.installedName} ${asset.name} ${asset.description} ${asset.origin}`.toLowerCase();

  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

const listParam = (value: string) => (value ? value.split(",") : []);

function counted(
  values: string[],
  label: (value: string) => string,
): FilterOption[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return [...counts]
    .map(([value, count]) => ({ value, label: label(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function AssetsPage({ kind }: { kind: AssetKind }) {
  const state = useAppState();
  const words = kinds[kind];
  const actions = useAssetActions();

  const [query, setQuery] = useQueryParam("q");
  const [group, setGroup] = useQueryParam("show", "all");
  const [origins, setOrigins] = useQueryParam("origin");
  const [tools, setTools] = useQueryParam("tool");
  const [sort, setSort] = useQueryParam("sort", "name");
  const [direction, setDirection] = useQueryParam("dir", "asc");
  const [pageParam, setPage] = useQueryParam("page", "1");
  const [sizeParam, setSize] = useQueryParam("rows", String(pageSizes[0]));
  const [openId, setOpenId] = useQueryParam("asset");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const all = useMemo(
    () => state.data?.assets.filter((asset) => asset.kind === kind) ?? [],
    [state.data, kind],
  );

  const activeGroup = tabs.find((t) => t.value === group)?.value ?? "all";
  const originFilter = listParam(origins);
  const toolFilter = listParam(tools);
  const sortKey: SortKey =
    sort === "state" || sort === "origin" ? sort : "name";

  const filtered = useMemo(() => {
    const originFilter = listParam(origins);
    const toolFilter = listParam(tools);
    const rows = all.filter(
      (asset) =>
        matches(asset, query.trim()) &&
        (!originFilter.length || originFilter.includes(asset.origin)) &&
        (!toolFilter.length ||
          asset.harnesses.some((h) => toolFilter.includes(h))),
    );

    rows.sort(sorters[sortKey]);
    if (direction === "desc") {
      rows.reverse();
    }

    return rows;
  }, [all, query, origins, tools, sortKey, direction]);

  const shown = filtered.filter((asset) => inGroup(asset, activeGroup));
  const counts = Object.fromEntries(
    tabs.map((tab) => [
      tab.value,
      filtered.filter((asset) => inGroup(asset, tab.value)).length,
    ]),
  );

  // A tab that is empty, or holds everything All does, narrows nothing; keep
  // it only while it's the one shown. Searching doesn't change which tabs show.
  const shownTabs = tabs.filter((tab) => {
    const total = all.filter((asset) => inGroup(asset, tab.value)).length;

    return (
      tab.value === "all" ||
      tab.value === activeGroup ||
      (total > 0 && total < all.length)
    );
  });

  const pageSize =
    pageSizes.find((s) => String(s) === sizeParam) ?? pageSizes[0];

  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
  const page = Math.min(Math.max(1, Number(pageParam) || 1), pageCount);
  const rows = shown.slice((page - 1) * pageSize, page * pageSize);

  const chosen = all.filter((asset) => selected.has(asset.id));
  const pageIds = rows.map((r) => r.id);
  const pageChecked =
    pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const pageMixed = !pageChecked && pageIds.some((id) => selected.has(id));
  const originOptions = counted(
    all.map((a) => a.origin),
    (value) => (value === "—" ? "Not selected" : value),
  );

  const showOrigin = originOptions.length > 1;
  const toolOptions = counted(
    all.flatMap((a) => a.harnesses),
    (value) => harnessShort[value as keyof typeof harnessShort] ?? value,
  );

  const filtering = Boolean(query || originFilter.length || toolFilter.length);

  const resetPage = () => setPage("1");
  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setDirection(direction === "asc" ? "desc" : "asc");
    } else {
      setSort(key);
      setDirection("asc");
    }
  };

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });

  const bulk = async (change: AssetChange) => {
    const targets = chosen.filter((asset) =>
      changesFor(asset).includes(change),
    );

    const done = await actions.change(change, kind, targets);
    if (done) {
      setSelected(new Set());
    }
  };

  const clearFilters = () => {
    setQuery("");
    setOrigins("");
    setTools("");
    resetPage();
  };

  const header = (
    <PageHeader
      title={words.many}
      description={state.data ? summaryLine(counts) : undefined}
      actions={
        <>
          {kind !== "mcp" ? <UpdateImportedButton kind={kind} /> : null}
          <Button onClick={() => addRequest.set(kind)}>
            <PlusIcon data-icon="inline-start" />
            Add {words.one}
          </Button>
        </>
      }
    />
  );

  if (state.isPending) {
    return (
      <>
        {header}
        <TableSkeleton />
      </>
    );
  }

  if (state.isError) {
    return (
      <>
        {header}
        <ErrorState error={state.error} retry={() => void state.refetch()} />
      </>
    );
  }

  const { offline, catalogProblem, home } = state.data;

  return (
    <>
      {header}
      {offline ? (
        <Notice tone="warning" title="Showing what's on this machine only">
          {offline}
        </Notice>
      ) : null}
      {!offline && catalogProblem ? (
        <Notice tone="warning" title={`Couldn't load ${words.many} to install`}>
          {catalogProblem}
        </Notice>
      ) : null}

      {all.length === 0 ? (
        <EmptyState
          icon={<PackageOpenIcon />}
          title={`No ${words.many} yet`}
          action={
            <Button onClick={() => addRequest.set(kind)}>
              <PlusIcon data-icon="inline-start" />
              Add {words.one}
            </Button>
          }
        >
          Add one from {words.addHint}. BarnDog keeps it in your local folder
          and installs it in every coding tool you use.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {shownTabs.length > 1 ? (
            <div
              role="tablist"
              aria-label={`Filter ${words.many} by state`}
              className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5"
            >
              {shownTabs.map((tab) => {
                const count = counts[tab.value] ?? 0;
                const active = tab.value === activeGroup;

                return (
                  <button
                    key={tab.value}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => {
                      setGroup(tab.value);
                      resetPage();
                    }}
                    className={cn(
                      "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active && "bg-muted text-foreground",
                      tab.value === "attention" &&
                        "text-warning hover:text-warning",
                    )}
                  >
                    {tab.label}
                    <span
                      data-numeric
                      className={cn(
                        "text-xs text-muted-foreground/80",
                        active && "text-muted-foreground",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                resetPage();
              }}
              placeholder={`Search ${words.many}…`}
              className="w-full sm:w-72"
            />
            {originOptions.length > 1 ? (
              <FilterMenu
                title="Origin"
                options={originOptions}
                selected={originFilter}
                onChange={(next) => {
                  setOrigins(next.join(","));
                  resetPage();
                }}
              />
            ) : null}
            {toolOptions.length > 1 ? (
              <FilterMenu
                title="Coding tool"
                options={toolOptions}
                selected={toolFilter}
                onChange={(next) => {
                  setTools(next.join(","));
                  resetPage();
                }}
              />
            ) : null}
            {filtering ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Reset
                <XIcon data-icon="inline-end" />
              </Button>
            ) : null}
          </div>

          <div className="overflow-hidden rounded-xl border">
            <Table className="table-fixed">
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-10 pl-3">
                    <Checkbox
                      aria-label="Select this page"
                      checked={pageMixed ? "indeterminate" : pageChecked}
                      disabled={!rows.length}
                      onCheckedChange={(on) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          for (const id of pageIds) {
                            if (on) {
                              next.add(id);
                            } else {
                              next.delete(id);
                            }
                          }

                          return next;
                        })
                      }
                    />
                  </TableHead>
                  <SortHead
                    sortKey="name"
                    current={sortKey}
                    direction={direction}
                    onSort={toggleSort}
                  >
                    Name
                  </SortHead>
                  <SortHead
                    sortKey="state"
                    current={sortKey}
                    direction={direction}
                    onSort={toggleSort}
                    className="w-28 sm:w-44"
                  >
                    State
                  </SortHead>
                  {showOrigin ? (
                    <SortHead
                      sortKey="origin"
                      current={sortKey}
                      direction={direction}
                      onSort={toggleSort}
                      className="hidden w-36 md:table-cell"
                    >
                      Origin
                    </SortHead>
                  ) : null}
                  <TableHead className="hidden w-48 lg:table-cell">
                    Coding tools
                  </TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    selected={selected.has(asset.id)}
                    onSelect={(on) => toggle(asset.id, on)}
                    onOpen={() => setOpenId(asset.id)}
                    showOrigin={showOrigin}
                  />
                ))}
              </TableBody>
            </Table>
            {!rows.length ? (
              <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <SearchXIcon className="size-5 text-muted-foreground" />
                <p className="text-sm font-medium">No {words.many} match</p>
                <p className="text-sm text-muted-foreground">
                  {filtering
                    ? "Try another search, or clear the filters."
                    : `None are ${tabs.find((t) => t.value === activeGroup)?.label.toLowerCase()}.`}
                </p>
                {filtering ? (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {shown.length > pageSizes[0] ? (
            <Paginator
              page={page}
              pageSize={pageSize}
              total={shown.length}
              noun={words.many}
              onPage={(next) => setPage(String(next))}
              onPageSize={(size) => {
                setSize(String(size));
                resetPage();
              }}
            />
          ) : null}
        </div>
      )}

      <BulkBar
        selected={chosen}
        onChange={bulk}
        onClear={() => setSelected(new Set())}
        noun={words}
      />
      <AssetSheet
        asset={all.find((asset) => asset.id === openId) ?? null}
        home={home}
        onClose={() => setOpenId("")}
      />
    </>
  );
}

const directionIcons = { asc: ArrowUpIcon, desc: ArrowDownIcon };
const ariaSort = { asc: "ascending", desc: "descending" } as const;

function SortHead({
  sortKey,
  current,
  direction,
  onSort,
  className,
  children,
}: {
  sortKey: SortKey;
  current: SortKey;
  direction: string;
  onSort: (key: SortKey) => void;
  className?: string;
  children: ReactNode;
}) {
  const active = current === sortKey;
  const order = direction === "desc" ? "desc" : "asc";
  const Icon = active ? directionIcons[order] : ChevronsUpDownIcon;

  return (
    <TableHead
      className={className}
      aria-sort={active ? ariaSort[order] : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="-ml-2 inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {children}
        <Icon
          className={cn("size-3.5", !active && "text-muted-foreground/60")}
        />
      </button>
    </TableHead>
  );
}

function AssetRow({
  asset,
  selected,
  onSelect,
  onOpen,
  showOrigin,
}: {
  asset: WebAsset;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onOpen: () => void;
  /** Every asset has one origin, such as a local folder alone: the column says nothing. */
  showOrigin: boolean;
}) {
  const { change, rename } = useAssetActions();
  const changes = changesFor(asset);
  const renamed = asset.installedName !== asset.name;
  const canRename = asset.state !== "available" && asset.origin !== "—";

  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      className="group cursor-pointer"
      onClick={(event) => {
        // React bubbles clicks from portals (the row's menu) through the row too.
        const target = event.target;
        if (
          target instanceof Element &&
          event.currentTarget.contains(target) &&
          !target.closest("button, [role=checkbox], a")
        ) {
          onOpen();
        }
      }}
    >
      <TableCell className="pl-3">
        <Checkbox
          aria-label={`Select ${asset.installedName}`}
          checked={selected}
          onCheckedChange={(on) => onSelect(on === true)}
        />
      </TableCell>
      <TableCell className="min-w-0 py-2.5">
        <button
          type="button"
          onClick={onOpen}
          className="block max-w-full truncate rounded-sm text-left font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {asset.installedName}
        </button>
        <p className="truncate text-xs text-muted-foreground">
          {renamed ? (
            <span className="text-foreground/70">
              Published as {asset.name}.{" "}
            </span>
          ) : null}
          {asset.description ||
            (asset.state === "removing" ? "No longer selected." : "")}
        </p>
      </TableCell>
      <TableCell>
        <StateBadge state={asset.state} />
        {asset.unsetVariables?.length ? (
          <p className="mt-0.5 truncate text-xs text-warning">
            Needs {asset.unsetVariables.join(", ")}
          </p>
        ) : null}
      </TableCell>
      {showOrigin ? (
        <TableCell className="hidden md:table-cell">
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {asset.origin}
          </span>
        </TableCell>
      ) : null}
      <TableCell className="hidden lg:table-cell">
        <span className="block truncate text-xs text-muted-foreground">
          {asset.harnesses.length
            ? asset.harnesses.map((h) => harnessShort[h]).join(", ")
            : "—"}
        </span>
      </TableCell>
      <TableCell className="pr-2 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${asset.installedName}`}
                className="text-muted-foreground opacity-70 group-hover:opacity-100 aria-expanded:opacity-100"
              />
            }
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={onOpen}>View details</DropdownMenuItem>
            {canRename ? (
              <DropdownMenuItem onClick={() => rename(asset)}>
                Rename…
              </DropdownMenuItem>
            ) : null}
            {changes.length ? <DropdownMenuSeparator /> : null}
            {changes.map((c) => (
              <DropdownMenuItem
                key={c}
                variant={c === "remove" ? "destructive" : "default"}
                onClick={() => void change(c, asset.kind, [asset])}
              >
                {c === "remove" ? "Remove…" : changeLabels[c]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}

const bulkOrder: AssetChange[] = ["install", "enable", "disable", "remove"];

/** Appears while rows are selected; each action says how many it applies to. */
function BulkBar({
  selected,
  onChange,
  onClear,
  noun,
}: {
  selected: WebAsset[];
  onChange: (change: AssetChange) => void;
  onClear: () => void;
  noun: { one: string; many: string };
}) {
  const open = selected.length > 0;
  const applicable = bulkOrder.flatMap((change) => {
    const count = selected.filter((a) => changesFor(a).includes(change)).length;

    return count ? [{ change, count }] : [];
  });

  return (
    <div
      aria-hidden={!open}
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 transition-[opacity,transform] duration-200 ease-(--ease-out)",
        open ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
      )}
    >
      <div
        role="toolbar"
        aria-label="Selected rows"
        className={cn(
          "flex items-center gap-1 rounded-xl border bg-popover p-1.5 pl-3 text-sm shadow-lg ring-1 ring-foreground/5",
          open && "pointer-events-auto",
        )}
      >
        <span data-numeric className="pr-2 font-medium whitespace-nowrap">
          {selected.length} selected
        </span>
        {applicable.map(({ change, count }) => (
          <Button
            key={change}
            size="sm"
            variant={change === "remove" ? "destructive" : "secondary"}
            tabIndex={open ? 0 : -1}
            onClick={() => onChange(change)}
          >
            {changeLabels[change]}
            {count !== selected.length ? (
              <span data-numeric className="opacity-70">
                {count}
              </span>
            ) : null}
          </Button>
        ))}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Clear selection of ${noun.many}`}
          tabIndex={open ? 0 : -1}
          onClick={onClear}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}
