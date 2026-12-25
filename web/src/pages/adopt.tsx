import { useMemo, useState } from "react";
import { HistoryIcon, InboxIcon, RotateCwIcon } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import { CopyCommand } from "@/components/copy-command";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SearchInput } from "@/components/search-input";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { harnessShort, plural, tildePath, type Harness } from "@/lib/labels";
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

function ReviewDialog({
  open,
  scan,
  picked,
  onClose,
  onAdopted,
}: {
  open: boolean;
  scan: Scan;
  picked: ReadonlySet<string>;
  onClose: () => void;
  onAdopted: (result: Result) => void;
}) {
  const run = useRun();
  const chosen = scan.assets.filter((a) => picked.has(a.key));
  const along = scan.assets.filter(
    (a) => !picked.has(a.key) && broughtAlong(a, picked),
  );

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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Adopt {plural(chosen.length + along.length, "asset")}?
          </DialogTitle>
          <DialogDescription>
            Originals move into ~/.barndog/adoptions/ and BarnDog installs its
            copies in their place, in every coding tool it manages. You can put
            them back any time.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-56 divide-y overflow-y-auto overscroll-contain rounded-lg border text-sm">
          {[...chosen, ...along].map((asset) => {
            const note = broughtAlong(asset, picked);

            return (
              <li key={asset.key} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-medium">
                  {asset.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {harnessShort[asset.harness]} · {kindWords[asset.kind]}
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
          <Notice tone="warning" title="URLs with a query string">
            {queries
              .map((q) => `${q.name} (${q.queryParameters.join(", ")})`)
              .join("; ")}
            . A query string can hold sensitive data, such as an API key.
            BarnDog keeps the URL as written: it stays on this machine and works
            as is.
          </Notice>
        ) : null}
        {values.length ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Values written into the tools' settings
            </p>
            <p className="text-sm text-pretty text-muted-foreground">
              BarnDog can keep them in ~/.barndog/secrets.json, which only you
              can read and which is never uploaded. Untick one to set it
              yourself.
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
                      <span className="font-mono text-sm">
                        {value.variable}
                      </span>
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
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void adopt()} disabled={busy}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Adopt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What to do now that BarnDog manages them: variables to set, servers to sign in to. */
function AdoptedDialog({
  result,
  onClose,
}: {
  result: Result | null;
  onClose: () => void;
}) {
  const state = useAppState();
  const home = state.data?.home ?? "";
  const signIns =
    result?.signIn.flatMap((s) =>
      s.harnesses.map((h) => `barndog mcp auth ${s.server} --harness ${h}`),
    ) ?? [];

  const kept = result?.values.filter((v) => v.kept) ?? [];

  return (
    <Dialog open={result !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Adopted {plural(result?.adopted.length ?? 0, "asset")}
          </DialogTitle>
          <DialogDescription>
            The originals wait in {result ? tildePath(result.backup, home) : ""}{" "}
            until you put them back.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm">
          {result?.notes.length ? (
            <div className="space-y-1.5">
              <p className="font-medium">Before they work</p>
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
          {result?.canShare ? (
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
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

  const undo = async (only?: string[]) => {
    const count = only?.length ?? open.length;
    const yes = await confirm({
      title: only
        ? `Put ${only[0]} back?`
        : `Put back ${plural(count, "asset")}?`,
      description:
        "BarnDog removes its copies and returns the originals to your coding tools. Edits made to BarnDog's copies since are lost.",
      confirm: "Put back",
    });

    if (yes) {
      await run(
        "undoAdoption",
        { id: adoption.id, only },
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
              <span className="shrink-0 text-xs text-muted-foreground">
                {harnessShort[item.harness]} · {kindWords[item.kind]}
              </span>
              {!item.undone && open.length > 1 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void undo([item.key])}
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

function ToolSection({
  harness,
  items,
  picked,
  home,
  onToggle,
}: {
  harness: Harness;
  items: Found[];
  picked: ReadonlySet<string>;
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
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const home = state.data?.home ?? "";

  const assets = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

    return (scan.data?.assets ?? []).filter((a) =>
      terms.every((t) =>
        `${a.name} ${kindWords[a.kind]} ${a.description}`
          .toLowerCase()
          .includes(t),
      ),
    );
  }, [scan.data, query]);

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
    setPicked((current) => {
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
      <div className="space-y-8 pb-20">
        {scan.data.assets.length ? (
          <div className="space-y-4">
            {scan.data.assets.length > 7 ? (
              <SearchInput
                value={query}
                onChange={setQuery}
                placeholder="Search what your tools have…"
                className="sm:max-w-sm"
              />
            ) : null}
            {tools.map(({ harness, items }) => (
              <ToolSection
                key={harness}
                harness={harness}
                items={items}
                picked={picked}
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

        <PastAdoptions />
      </div>

      {picked.size ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4 md:pl-(--sidebar-width)">
          <div className="pointer-events-auto flex items-center gap-3 rounded-xl border bg-popover py-2 pr-2 pl-4 shadow-lg animate-in fade-in-0 slide-in-from-bottom-2 duration-200 ease-(--ease-out)">
            <span className="text-sm" data-numeric>
              {plural(picked.size, "asset")} chosen
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPicked(new Set())}
            >
              Clear
            </Button>
            <Button size="sm" onClick={() => setReviewing(true)}>
              Review and adopt…
            </Button>
          </div>
        </div>
      ) : null}

      {reviewing ? (
        <ReviewDialog
          open
          scan={scan.data}
          picked={picked}
          onClose={() => setReviewing(false)}
          onAdopted={(output) => {
            setReviewing(false);
            setPicked(new Set());
            if (
              output.notes.length ||
              output.signIn.length ||
              output.canShare
            ) {
              setResult(output);
            }
          }}
        />
      ) : null}
      <AdoptedDialog result={result} onClose={() => setResult(null)} />
    </>
  );
}
