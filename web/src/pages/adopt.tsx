import { useMemo, useState } from "react";
import {
  ChevronRightIcon,
  HistoryIcon,
  InboxIcon,
  RotateCwIcon,
} from "lucide-react";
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
  byName,
  harnessShort,
  plural,
  tildePath,
  toolNames,
  type Harness,
  type WebAsset,
} from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Scan = Output<"scanNative">;

type Found = Scan["assets"][number];

type Result = Output<"adoptNative">;

type Adoption = Output<"listAdoptions">[number];

const kindWords: Record<Found["kind"], string> = {
  skill: "Skill",
  mcp: "MCP server",
  hook: "Hook",
};

const toolOrder: Harness[] = ["claude", "codex", "cursor", "opencode"];

const kindOrder = Object.keys(kindWords);

/** Skills, then MCP servers, then Hooks, each by name. */
const byKindAndName = (a: Found, b: Found) =>
  kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
  byName(a.name, b.name);

/** The asset another pick already brings along, and how. */
function broughtAlong(asset: Found, picked: ReadonlySet<string>) {
  const twin = asset.sameName.find((other) => picked.has(other.key));
  if (!twin) {
    return null;
  }

  const tool = harnessShort[twin.harness];

  return asset.identical
    ? { text: `Comes with ${tool}'s copy`, replaced: false }
    : { text: `Replaced by ${tool}'s copy`, replaced: true };
}

function sharing(asset: Found) {
  if (!asset.sameName.length) {
    return null;
  }

  const tools = asset.sameName
    .map((other) => harnessShort[other.harness])
    .join(", ");

  return asset.identical ? `Same as in ${tools}` : `Differs from ${tools}`;
}

/* ---------- Review ---------- */

/** What's about to be adopted, as found when the person asked to review it. */
type Picks = { assets: Found[]; picked: ReadonlySet<string> };

function Review({
  picks: { assets, picked },
  onClose,
  onAdopted,
}: {
  picks: Picks;
  onClose: () => void;
  onAdopted: (result: Result) => void;
}) {
  const run = useRun();
  const chosen = assets.filter((a) => picked.has(a.key));
  // Each pick, then the other tools' assets that BarnDog's one copy takes over from.
  const rows = chosen.flatMap((pick) => [
    pick,
    ...assets.filter(
      (a) =>
        !picked.has(a.key) &&
        a.sameName.some((other) => other.key === pick.key),
    ),
  ]);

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
      { keys: [...picked], keep },
      {
        pending: `Adopting ${plural(picked.size, "asset")}…`,
        done: (output) => `Adopted ${plural(output.adopted.length, "asset")}`,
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
        <DialogTitle>Adopt {plural(rows.length, "asset")}?</DialogTitle>
        <DialogDescription>
          Originals move into ~/.barndog/adoptions/ and BarnDog installs its
          copies in their place, in every coding tool it manages. You can put
          them back any time.
        </DialogDescription>
      </DialogHeader>
      <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border text-sm">
        {rows.map((asset) => {
          const note = broughtAlong(asset, picked);

          return (
            <li key={asset.key} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">
                {asset.name}
              </span>
              <span className="flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground">
                {kindWords[asset.kind]}
                <ToolLogos tools={[asset.harness]} />
              </span>
              {note?.replaced ? (
                <Badge
                  variant="outline"
                  className="border-warning/40 text-warning"
                >
                  replaced
                </Badge>
              ) : null}
            </li>
          );
        })}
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
          Adopted {plural(result.adopted.length, "asset")}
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
function putBack(adoption: Adoption, open: number) {
  if (adoption.status === "undone") {
    return " · all put back";
  }

  return open < adoption.items.length
    ? ` · ${adoption.items.length - open} put back`
    : "";
}

function AdoptionItem({ adoption }: { adoption: Adoption }) {
  const run = useRun();
  const open = adoption.items.filter((item) => !item.undone);

  /** Puts back one asset, or all that are left. */
  const undo = async (item?: Adoption["items"][number]) => {
    // Tools that had the same name share BarnDog's one copy, so they go back together.
    const together = open.filter((other) => !item || other.copy === item.copy);
    const tools = toolNames(together.map((other) => other.harness));
    const yes = await confirm({
      title: item
        ? `Put ${item.name} back?`
        : `Put back ${plural(open.length, "asset")}?`,
      description: item
        ? `BarnDog removes its copy and returns the original to ${tools}.`
        : `BarnDog removes its copies and returns the originals to ${tools}.`,
      confirm: "Put back",
    });

    if (yes) {
      await run(
        "undoAdoption",
        { id: adoption.id, only: item && [item.key] },
        {
          pending: "Putting the originals back…",
          done: (output) =>
            `Put back ${plural(output.restored.length, "asset")}`,
        },
      );
    }
  };

  return (
    <li className="px-4 py-3">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3">
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-(--ease-out) group-open:rotate-90" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">
              {dateFormat.format(new Date(adoption.createdAt))}
            </span>
            <span className="block text-xs text-muted-foreground">
              {plural(adoption.items.length, "asset")}
              {putBack(adoption, open.length)}
              {adoption.status === "pending" ? " · didn't finish" : ""}
            </span>
          </span>
          {open.length ? (
            <Button
              variant="outline"
              size="sm"
              onClick={(event) => {
                event.preventDefault();
                void undo();
              }}
            >
              <RotateCwIcon data-icon="inline-start" className="-scale-x-100" />
              {adoption.status === "pending" ? "Finish undoing" : "Put back"}
            </Button>
          ) : null}
        </summary>
        <ul className="mt-3 divide-y rounded-lg border">
          {adoption.items.map((item) => (
            <li
              key={item.key}
              className="flex items-center gap-3 px-3 py-2 text-sm"
            >
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  item.undone && "text-muted-foreground line-through",
                )}
              >
                {item.name}
              </span>
              <span className="flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground">
                {kindWords[item.kind]}
                <ToolLogos tools={[item.harness]} />
              </span>
              {!item.undone && open.length > 1 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void undo(item)}
                >
                  Put back
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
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
        <HistoryIcon className="size-4 text-muted-foreground" />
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

/** BarnDog's own copy of an asset the tool also has, when it's installed under another name. */
const besides = (found: Found, assets: readonly WebAsset[]) =>
  assets.find(
    ({ kind, name, installedName, harnesses }) =>
      kind === found.kind &&
      name === found.name &&
      installedName !== name &&
      harnesses.includes(found.harness),
  );

function ToolSection({
  harness,
  items,
  picked,
  managed,
  home,
  onToggle,
}: {
  harness: Harness;
  items: Found[];
  picked: ReadonlySet<string>;
  /** What BarnDog installs already. */
  managed: readonly WebAsset[];
  home: string;
  onToggle: (key: string, on: boolean) => void;
}) {
  const open = items.filter(
    (a) => picked.has(a.key) || !broughtAlong(a, picked),
  );

  const allOn = open.length > 0 && open.every((a) => picked.has(a.key));

  return (
    <section className="overflow-hidden rounded-xl border">
      <header className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2.5">
        <ToolLogo tool={harness} />
        <h2 className="flex-1 text-sm font-medium">
          {harnessShort[harness]}{" "}
          <span className="font-normal text-muted-foreground">
            {items.length}
          </span>
        </h2>
        {open.length > 1 ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => open.forEach((a) => onToggle(a.key, !allOn))}
          >
            {allOn ? "Choose none" : "Choose all"}
          </Button>
        ) : null}
      </header>
      <ul className="divide-y">
        {items.map((asset) => {
          const id = `adopt-${asset.key}`;
          const along = picked.has(asset.key)
            ? null
            : broughtAlong(asset, picked);

          const note = sharing(asset);
          const other = besides(asset, managed);

          return (
            <li key={asset.key}>
              <label
                htmlFor={id}
                className={cn(
                  "flex items-start gap-3 px-4 py-2.5",
                  along ? "cursor-default" : "cursor-pointer hover:bg-muted/40",
                )}
              >
                <Checkbox
                  id={id}
                  className="mt-0.5"
                  checked={picked.has(asset.key) || Boolean(along)}
                  disabled={Boolean(along)}
                  onCheckedChange={(on) => onToggle(asset.key, on === true)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-medium">{asset.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {kindWords[asset.kind]}
                    </span>
                    {along ? (
                      <span
                        className={cn(
                          "text-xs",
                          along.replaced
                            ? "text-warning"
                            : "text-muted-foreground",
                        )}
                      >
                        {along.text}
                      </span>
                    ) : null}
                    {!along && note ? (
                      <span className="text-xs text-muted-foreground">
                        {note}
                      </span>
                    ) : null}
                  </span>
                  {asset.description ? (
                    <span className="line-clamp-1 text-xs text-muted-foreground">
                      {asset.description}
                    </span>
                  ) : null}
                  {other ? (
                    <span className="block text-xs text-muted-foreground">
                      Your own copy. BarnDog's, from {other.origin}, is
                      installed beside it as{" "}
                      <span className="font-mono">{other.installedName}</span>.
                    </span>
                  ) : null}
                  <span className="block truncate font-mono text-[11px] text-muted-foreground/80">
                    {tildePath(asset.location, home)}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function AdoptPage() {
  const scan = useRoute("scanNative", {});
  const state = useAppState();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [review, setReview] = useState<Picks | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const home = state.data?.home ?? "";

  const found = useMemo(
    () => [...(scan.data?.assets ?? [])].sort(byKindAndName),
    [scan.data],
  );

  const assets = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

    return found.filter((a) =>
      terms.every((t) =>
        `${a.name} ${kindWords[a.kind]} ${a.description}`
          .toLowerCase()
          .includes(t),
      ),
    );
  }, [found, query]);

  // A tool's settings may change while the page is open, taking a ticked asset away.
  const picked = useMemo(
    () => new Set(found.filter((a) => ticked.has(a.key)).map((a) => a.key)),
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

  const toggle = (key: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) {
        next.add(key);
      } else {
        next.delete(key);
      }

      return next;
    });

  const tools = toolOrder
    .map((harness) => ({
      harness,
      items: assets.filter((a) => a.harness === harness),
    }))
    .filter((group) => group.items.length);

  const { skipped } = scan.data;

  return (
    <>
      {header}
      <div className="space-y-8">
        {found.length ? (
          <div className="space-y-4">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Search what your tools have"
              className="sm:max-w-sm"
            />
            {tools.map(({ harness, items }) => (
              <ToolSection
                key={harness}
                harness={harness}
                items={items}
                picked={picked}
                managed={state.data?.assets ?? []}
                home={home}
                onToggle={toggle}
              />
            ))}
            {!tools.length ? (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing matches “{query}”.
              </p>
            ) : null}
          </div>
        ) : (
          <EmptyState icon={<InboxIcon />} title="Nothing to adopt">
            Your coding tools have no Skills, MCP servers or Hooks that BarnDog
            doesn't already manage.
          </EmptyState>
        )}

        {skipped.length ? (
          <details className="rounded-xl border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {plural(skipped.length, "asset")} can't be adopted
            </summary>
            <ul className="mt-3 space-y-2">
              {skipped.map((s) => (
                <li key={`${s.harness}/${s.kind}/${s.name}`}>
                  <span className="font-medium">{s.name}</span>{" "}
                  <span className="text-muted-foreground">
                    · {harnessShort[s.harness]} · {s.reason}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <SetAside />
        <PastAdoptions />
      </div>

      {picked.size ? (
        <SelectionBar
          label={`${plural(picked.size, "asset")} chosen`}
          onClear={() => setTicked(new Set())}
        >
          <Button
            size="sm"
            onClick={() => setReview({ assets: found, picked })}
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
