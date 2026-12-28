import { useMemo, useState } from "react";
import { IconHistory, IconInbox, IconArrowBackUp } from "@tabler/icons-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CopyCommand } from "@/components/copy-command";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Disclosure } from "@/components/disclosure";
import { FilterMenu } from "@/components/filter-menu";
import { FilterTabs } from "@/components/filter-tabs";
import { KindIcon } from "@/components/kind-icon";
import { Notice } from "@/components/notice";
import { BusyButton } from "@/components/busy-button";
import { PageHeader } from "@/components/page-header";
import { RequestDialog } from "@/components/request-dialog";
import { SetAside } from "@/components/set-aside";
import { SearchInput } from "@/components/search-input";
import { SelectionBar } from "@/components/selection-bar";
import { ToolLogo, ToolLogos } from "@/components/tool-logo";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import {
  adoptables,
  groupByTools,
  replacedBy,
  type Adoptable,
  type ToolGroup,
} from "@/lib/adoptable";
import {
  harnessShort,
  kindList,
  kinds,
  plural,
  tildePath,
  toolNames,
  type AssetKind,
  type Harness,
  type WebAsset,
} from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { cn } from "@/lib/utils";

type Result = Output<"adoptNative">;

type Adoption = Output<"listAdoptions">[number];

/** A tool's asset as adopted: matching copies in other tools are the same one. */
const assetCount = (items: readonly { kind: AssetKind; name: string }[]) =>
  new Set(items.map(({ kind, name }) => `${kind}/${name}`)).size;

/* ---------- Review ---------- */

/** What's about to be adopted, as found when the person asked to review it. */
type Picks = { picked: readonly Adoptable[]; replaced: readonly Adoptable[] };

function Review({
  picks: { picked, replaced },
  onClose,
  onAdopted,
}: {
  picks: Picks;
  onClose: () => void;
  onAdopted: (result: Result) => void;
}) {
  const run = useRun();
  const chosen = picked.map((row) => row.asset);
  const count = plural(picked.length, "asset");

  const values = chosen.flatMap((asset) =>
    asset.values.map((value) => ({ server: asset.name, ...value })),
  );

  const queries = chosen.filter((a) => a.queryParameters.length);
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const valueKey = (value: { server: string; variable: string }) =>
    `${value.server}/${value.variable}`;

  const adopt = async () => {
    setBusy(true);
    const keep = values
      .filter((v) => !dropped.has(valueKey(v)))
      .map(({ server, variable }) => ({ server, variable }));

    const result = await run(
      "adoptNative",
      { keys: picked.map((row) => row.key), keep },
      {
        pending: `Adopting ${count}…`,
        done: `Adopted ${count}`,
      },
    );

    setBusy(false);
    if (result) {
      onAdopted(result);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Adopt {count}?</DialogTitle>
        <DialogDescription>
          Originals move into ~/.barndog/adoptions/ and BarnDog installs its
          copies in their place, in every coding tool it manages. You can put
          them back any time.
        </DialogDescription>
      </DialogHeader>
      <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border text-sm">
        {[...picked, ...replaced].map((row) => (
          <li key={row.key} className="flex items-center gap-2.5 px-3 py-2">
            <KindIcon
              kind={row.asset.kind}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate font-medium">
              {row.asset.name}
            </span>
            {replaced.includes(row) ? (
              <Badge
                variant="outline"
                className="border-warning/40 text-warning"
              >
                Replaced
              </Badge>
            ) : null}
            <ToolLogos tools={row.tools} />
          </li>
        ))}
      </ul>
      {queries.length ? (
        <Notice
          tone="warning"
          title="URLs with a query string"
          className="mb-0"
        >
          {queries
            .map((q) => `${q.name} (${q.queryParameters.join(", ")})`)
            .join("; ")}
          . A query string can hold sensitive data, such as an API key. BarnDog
          keeps the URL as written: it stays on this machine and works as is.
        </Notice>
      ) : null}
      {values.length ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            Values written into the tools' settings
          </p>
          <p className="text-sm text-pretty text-muted-foreground">
            BarnDog can keep them in ~/.barndog/secrets.json, which only you can
            read and which is never uploaded. Untick one to set it yourself.
          </p>
          <ul className="space-y-1">
            {values.map((value) => {
              const id = `keep-${valueKey(value)}`;

              return (
                <li key={id}>
                  <label
                    htmlFor={id}
                    className="flex cursor-pointer items-center gap-3 rounded-md px-1 py-1 hover:bg-muted/40"
                  >
                    <Checkbox
                      id={id}
                      checked={!dropped.has(valueKey(value))}
                      onCheckedChange={(on) =>
                        setDropped((current) => {
                          const next = new Set(current);
                          if (on) {
                            next.delete(valueKey(value));
                          } else {
                            next.add(valueKey(value));
                          }

                          return next;
                        })
                      }
                    />
                    <span className="font-mono text-sm">{value.variable}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {value.server}: {value.key}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <BusyButton busy={busy} onClick={() => void adopt()}>
          Adopt
        </BusyButton>
      </DialogFooter>
    </>
  );
}

/** What to do now that BarnDog manages them: variables to set, servers to sign in to. */
function Adopted({ result, onDone }: { result: Result; onDone: () => void }) {
  const home = useAppState().data?.home ?? "";
  const kept = result.values.filter((value) => value.kept);
  // Adopted servers live in the local folder, where another set may have one of the same name.
  const signIns = result.signIn.flatMap(({ server, harnesses }) =>
    harnesses.map(
      (harness) =>
        `barndog mcp auth ${server} --origin local --harness ${harness}`,
    ),
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Adopted {plural(assetCount(result.adopted), "asset")}
        </DialogTitle>
        <DialogDescription>
          The originals wait in {tildePath(result.backup, home)} until you put
          them back.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        {result.notes.length ? (
          <div className="space-y-1.5">
            <p className="font-medium">Good to know</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {result.notes.map((note) => (
                <li key={`${note.kind}/${note.name}/${note.text}`}>
                  <span className="font-medium text-foreground">
                    {note.name}
                  </span>
                  : {note.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {kept.length ? (
          <p className="text-muted-foreground">
            Kept on this machine:{" "}
            {kept.map((v) => `${v.variable} (${v.server})`).join(", ")}.
          </p>
        ) : null}
        {signIns.length ? (
          <div className="space-y-1.5">
            <p className="font-medium">Sign in again in your terminal</p>
            {signIns.map((command) => (
              <CopyCommand key={command} command={command} />
            ))}
          </div>
        ) : null}
        {result.canShare ? (
          <p className="text-muted-foreground">
            They're in your local folder. To share one with your team, run{" "}
            <span className="font-medium text-foreground">
              barndog local move
            </span>
            .
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}

/* ---------- Past adoptions ---------- */

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** " · 2 put back", or nothing while every asset is still adopted. */
function putBack(all: number, open: number) {
  if (open === 0) {
    return " · all put back";
  }

  return open < all ? ` · ${all - open} put back` : "";
}

/** One adopted asset, which tools with the same name share and get back together. */
type AdoptedCopy = {
  key: string;
  kind: AssetKind;
  name: string;
  tools: Harness[];
  undone: boolean;
};

function copiesOf({ items }: Adoption): AdoptedCopy[] {
  const copies = new Map<string, AdoptedCopy>();
  for (const { key, kind, name, harness, undone, copy = key } of items) {
    const known = copies.get(copy);
    if (known) {
      known.tools.push(harness);
      known.undone &&= undone;
    } else {
      copies.set(copy, { key, kind, name, tools: [harness], undone });
    }
  }

  return [...copies.values()];
}

function AdoptionItem({ adoption }: { adoption: Adoption }) {
  const run = useRun();
  const assets = copiesOf(adoption);
  const open = assets.filter((asset) => !asset.undone);

  /** Puts back one asset, or all that are left. */
  const undo = async (asset?: AdoptedCopy) => {
    const together = asset ? [asset] : open;
    const tools = toolNames(together.flatMap((other) => other.tools));
    const yes = await confirm({
      title: asset
        ? `Put ${asset.name} back?`
        : `Put back ${plural(open.length, "asset")}?`,
      description: asset
        ? `BarnDog removes its copy and returns the original to ${tools}.`
        : `BarnDog removes its copies and returns the originals to ${tools}.`,
      confirm: "Put back",
    });

    if (yes) {
      await run(
        "undoAdoption",
        { id: adoption.id, only: asset && [asset.key] },
        {
          pending: "Putting the originals back…",
          done: `Put back ${plural(together.length, "asset")}`,
        },
      );
    }
  };

  return (
    <li className="p-2 pr-4">
      <Disclosure
        title={
          <>
            <span className="block text-sm font-medium">
              {dateFormat.format(new Date(adoption.createdAt))}
            </span>
            <span className="block text-xs font-normal text-muted-foreground">
              {plural(assets.length, "asset")}
              {putBack(assets.length, open.length)}
              {adoption.status === "pending" ? " · didn't finish" : ""}
            </span>
          </>
        }
        action={
          open.length ? (
            <Button variant="outline" size="sm" onClick={() => void undo()}>
              <IconArrowBackUp data-icon="inline-start" />
              {adoption.status === "pending" ? "Finish undoing" : "Put back"}
            </Button>
          ) : null
        }
      >
        <ul className="divide-y rounded-lg border">
          {assets.map((asset) => (
            <li
              key={asset.key}
              className="flex items-center gap-2.5 px-3 py-2 text-sm"
            >
              <KindIcon
                kind={asset.kind}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  asset.undone && "text-muted-foreground line-through",
                )}
              >
                {asset.name}
              </span>
              <ToolLogos tools={asset.tools} />
              {!asset.undone && open.length > 1 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void undo(asset)}
                >
                  Put back
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Disclosure>
    </li>
  );
}

function PastAdoptions() {
  const adoptions = useRoute("listAdoptions", {});

  if (!adoptions.data?.length) {
    return null;
  }

  const newestFirst = [...adoptions.data].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <IconHistory className="size-4 text-muted-foreground" />
        Past adoptions
      </h2>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {newestFirst.map((adoption) => (
          <AdoptionItem key={adoption.id} adoption={adoption} />
        ))}
      </ul>
    </section>
  );
}

/* ---------- Page ---------- */

/** BarnDog's own copy of an asset a tool also has, installed under another name. */
const besides = ({ asset, tools }: Adoptable, managed: readonly WebAsset[]) =>
  managed.find(
    ({ kind, name, installedName, harnesses }) =>
      kind === asset.kind &&
      name === asset.name &&
      installedName !== name &&
      harnesses.some((tool) => tools.includes(tool)),
  );

/** What sets a row apart: another version it gives way to, or one elsewhere. */
function VersionNote({
  row,
  winner,
}: {
  row: Adoptable;
  winner: Adoptable | undefined;
}) {
  if (!winner && !row.differsIn.length) {
    return null;
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs",
        winner ? "text-warning" : "text-muted-foreground",
      )}
    >
      {winner ? "Replaced by the version in" : "Different version in"}
      <ToolLogos tools={winner ? winner.tools : row.differsIn} />
    </span>
  );
}

function AdoptableRow({
  row,
  checked,
  winner,
  other,
  home,
  onToggle,
}: {
  row: Adoptable;
  checked: boolean;
  /** The picked version that replaces this one. */
  winner: Adoptable | undefined;
  /** BarnDog's copy beside it. */
  other: WebAsset | undefined;
  home: string;
  onToggle: (on: boolean) => void;
}) {
  const { asset, key } = row;
  const id = `adopt-${key}`;

  return (
    <li>
      <label
        htmlFor={id}
        className={cn(
          "flex items-start gap-3 px-4 py-2.5",
          winner ? "cursor-default" : "cursor-pointer hover:bg-muted/40",
        )}
      >
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={checked}
          disabled={Boolean(winner)}
          onCheckedChange={(on) => onToggle(on === true)}
        />
        <KindIcon
          kind={asset.kind}
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-sm font-medium">{asset.name}</span>
            <VersionNote row={row} winner={winner} />
          </span>
          {asset.description ? (
            <span className="line-clamp-1 text-xs text-muted-foreground">
              {asset.description}
            </span>
          ) : null}
          <span className="block truncate font-mono text-[11px] text-muted-foreground/80">
            {row.locations.map((path) => tildePath(path, home)).join(", ")}
          </span>
          {other ? (
            <span className="block text-xs text-muted-foreground">
              BarnDog also installs its own copy, as{" "}
              <span className="font-mono">{other.installedName}</span>.
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
}

/** The assets exactly these tools have, matching in each of them. */
function GroupSection({
  group: { tools, items },
  picked,
  managed,
  home,
  onToggle,
}: {
  group: ToolGroup;
  picked: readonly Adoptable[];
  /** What BarnDog installs already. */
  managed: readonly WebAsset[];
  home: string;
  onToggle: (keys: readonly string[], on: boolean) => void;
}) {
  const open = items.filter((row) => !replacedBy(row, picked));
  const allOn = open.length > 0 && open.every((row) => picked.includes(row));

  return (
    <section className="overflow-hidden rounded-xl border">
      <header className="flex min-h-11 items-center gap-2.5 border-b bg-muted/30 px-4 py-2">
        <span className="flex items-center gap-2">
          {tools.map((tool) => (
            <ToolLogo key={tool} tool={tool} />
          ))}
        </span>
        <h2 className="min-w-0 flex-1 text-sm font-medium">
          {tools.length > 1 ? "Same in " : "Only in "}
          {toolNames(tools)}{" "}
          <span data-numeric className="font-normal text-muted-foreground">
            {items.length}
          </span>
        </h2>
        <Button
          variant="ghost"
          size="xs"
          disabled={!open.length}
          onClick={() =>
            onToggle(
              open.map((row) => row.key),
              !allOn,
            )
          }
        >
          {allOn ? "Choose none" : "Choose all"}
        </Button>
      </header>
      <ul className="divide-y">
        {items.map((row) => (
          <AdoptableRow
            key={row.key}
            row={row}
            checked={picked.includes(row)}
            winner={replacedBy(row, picked)}
            other={besides(row, managed)}
            home={home}
            onToggle={(on) => onToggle([row.key], on)}
          />
        ))}
      </ul>
    </section>
  );
}

const kindFilters = ["all", ...kindList] as const;

type KindFilter = (typeof kindFilters)[number];

const isKindFilter = (value: string): value is KindFilter =>
  kindFilters.some((known) => known === value);

export function AdoptPage() {
  const scan = useRoute("scanNative", {});
  const state = useAppState();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useQueryParam("q");
  const [kindParam, setKind] = useQueryParam("kind", "all");
  const [toolParam, setTools] = useQueryParam("tool");
  const [review, setReview] = useState<Picks | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const home = state.data?.home ?? "";
  const kind = isKindFilter(kindParam) ? kindParam : "all";
  const tools = toolParam ? toolParam.split(",") : [];

  const found = useMemo(() => adoptables(scan.data?.assets ?? []), [scan.data]);

  // A tool's settings may change while the page is open, taking a ticked asset away.
  const picked = useMemo(
    () => found.filter((row) => ticked.has(row.key)),
    [found, ticked],
  );

  const header = (
    <PageHeader
      title="Adopt"
      description="Let BarnDog manage the Skills, MCP servers and Hooks your coding tools already have. BarnDog keeps the originals, so you can put them back."
    />
  );

  if (scan.isPending) {
    return (
      <>
        {header}
        <TableSkeleton rows={6} />
      </>
    );
  }

  if (scan.isError) {
    return (
      <>
        {header}
        <ErrorState error={scan.error} retry={() => void scan.refetch()} />
      </>
    );
  }

  const toggle = (keys: readonly string[], on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) {
          next.add(key);
        } else {
          next.delete(key);
        }
      }

      return next;
    });

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = found.filter(
    ({ asset, tools: having }) =>
      (!tools.length || having.some((tool) => tools.includes(tool))) &&
      terms.every((term) =>
        `${asset.name} ${asset.description}`.toLowerCase().includes(term),
      ),
  );

  const ofKind = (filter: KindFilter) =>
    matching.filter((row) => filter === "all" || row.asset.kind === filter);

  const groups = groupByTools(ofKind(kind));
  const toolOptions = (Object.keys(harnessShort) as Harness[])
    .map((tool) => ({
      value: tool,
      label: harnessShort[tool],
      count: found.filter((row) => row.tools.includes(tool)).length,
      icon: <ToolLogo tool={tool} />,
    }))
    .filter((option) => option.count);

  const { skipped } = scan.data;

  return (
    <>
      {header}
      <div className="space-y-8">
        {found.length ? (
          <div className="space-y-4">
            <div className="space-y-3">
              <FilterTabs
                label="Filter by kind"
                tabs={kindFilters.map((value) => ({
                  value,
                  label: value === "all" ? "All" : kinds[value].many,
                  count: ofKind(value).length,
                }))}
                active={kind}
                onChange={setKind}
              />
              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search what your tools have"
                  className="w-full sm:w-72"
                />
                <FilterMenu
                  title="Coding tool"
                  options={toolOptions}
                  selected={tools}
                  onChange={(next) => setTools(next.join(","))}
                />
              </div>
            </div>
            {groups.map((group) => (
              <GroupSection
                key={group.id}
                group={group}
                picked={picked}
                managed={state.data?.assets ?? []}
                home={home}
                onToggle={toggle}
              />
            ))}
            {!groups.length ? (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing matches these filters.
              </p>
            ) : null}
          </div>
        ) : (
          <EmptyState icon={<IconInbox />} title="Nothing to adopt">
            Your coding tools have no Skills, MCP servers or Hooks that BarnDog
            doesn't already manage.
          </EmptyState>
        )}

        {skipped.length ? (
          <Disclosure
            title={`${skipped.length} can't be adopted`}
            className="rounded-xl border p-2 text-sm"
          >
            <ul className="space-y-2 px-2 pb-2">
              {skipped.map((s) => (
                <li
                  key={`${s.harness}/${s.kind}/${s.name}`}
                  className="flex items-start gap-2.5"
                >
                  <span className="flex h-5 items-center">
                    <ToolLogos tools={[s.harness]} />
                  </span>
                  <span>
                    <span className="font-medium">{s.name}</span>{" "}
                    <span className="text-muted-foreground">{s.reason}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}

        <SetAside />
        <PastAdoptions />
      </div>

      {picked.length ? (
        <SelectionBar
          label={`${plural(picked.length, "asset")} chosen`}
          onClear={() => setTicked(new Set())}
        >
          <Button
            size="sm"
            onClick={() =>
              setReview({
                picked,
                replaced: found.filter((row) => replacedBy(row, picked)),
              })
            }
          >
            Review and adopt
          </Button>
        </SelectionBar>
      ) : null}

      <RequestDialog
        request={review}
        onClose={() => setReview(null)}
        className="sm:max-w-lg"
      >
        {(picks) => (
          <Review
            picks={picks}
            onClose={() => setReview(null)}
            onAdopted={(output) => {
              setReview(null);
              setTicked(new Set());
              if (
                output.notes.length ||
                output.signIn.length ||
                output.canShare
              ) {
                setResult(output);
              }
            }}
          />
        )}
      </RequestDialog>
      <RequestDialog
        request={result}
        onClose={() => setResult(null)}
        className="sm:max-w-lg"
      >
        {(shown) => <Adopted result={shown} onDone={() => setResult(null)} />}
      </RequestDialog>
    </>
  );
}
