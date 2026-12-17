/** Everything about one asset, and every change that applies to it, in a side panel. */
import { useState, type ReactNode } from "react";
import { CopyIcon, PlayIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { StateBadge } from "./state-badge";
import { CopyCommand } from "./copy-command";
import { ErrorState } from "./load-state";
import { confirm } from "./dialogs";
import { call, type Output } from "@/lib/api";
import { toastError, useRun } from "@/lib/actions";
import {
  changeLabels,
  changesFor,
  changeVariants,
  useAssetActions,
} from "@/lib/asset-actions";
import { harnessShort, kinds, tildePath, type WebAsset } from "@/lib/labels";
import { useRoute } from "@/lib/queries";
import { navigate } from "@/lib/router";
import { VariableStatus } from "./variable-status";

type PackageDetails = Output<"showPackage">;

type Compatibility = NonNullable<PackageDetails["compatibility"]>[number];

type HookHarness = Compatibility["harness"];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DetailsSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}

export function AssetSheet({
  asset,
  home,
  onClose,
}: {
  asset: WebAsset | null;
  home: string;
  onClose: () => void;
}) {
  return (
    <Sheet open={asset !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 duration-300 ease-(--ease-drawer) sm:max-w-xl">
        {asset ? <SheetBody asset={asset} home={home} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function SheetBody({ asset, home }: { asset: WebAsset; home: string }) {
  const { change, rename } = useAssetActions();
  const changes = changesFor(asset);
  const leftover = asset.origin === "—";
  const words = kinds[asset.kind];

  return (
    <>
      <SheetHeader className="gap-2 border-b p-5 pr-12">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>{words.one}</span>
          <span aria-hidden>·</span>
          <StateBadge state={asset.state} />
        </div>
        <SheetTitle className="text-lg break-all">
          {asset.installedName}
        </SheetTitle>
        <SheetDescription className="text-pretty">
          {asset.description || "No description."}
        </SheetDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          {changes.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={changeVariants[c]}
              onClick={() => void change(c, asset.kind, [asset])}
            >
              {changeLabels[c]}
            </Button>
          ))}
          {asset.state !== "available" && !leftover ? (
            <Button size="sm" variant="outline" onClick={() => rename(asset)}>
              Rename
            </Button>
          ) : null}
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        <Section title="On this machine">
          <Facts
            rows={[
              [
                "Installed as",
                <span className="font-mono">{asset.installedName}</span>,
              ],
              ...(asset.installedName !== asset.name
                ? ([
                    [
                      "Published as",
                      <span className="font-mono">{asset.name}</span>,
                    ],
                  ] as [string, ReactNode][])
                : []),
              [
                "Origin",
                leftover ? (
                  "No longer selected"
                ) : (
                  <span className="font-mono">{asset.origin}</span>
                ),
              ],
              ["Selected by", asset.via.length ? asset.via.join(", ") : "—"],
              [
                "Coding tools",
                asset.harnesses.length
                  ? asset.harnesses.map((h) => harnessShort[h]).join(", ")
                  : "None yet",
              ],
            ]}
          />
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

        {!leftover && asset.kind === "mcp" ? (
          <McpDetails asset={asset} />
        ) : null}
        {!leftover && asset.kind !== "mcp" ? (
          <PackageSection asset={asset} />
        ) : null}
      </div>
    </>
  );
}

function PackageSection({ asset }: { asset: WebAsset }) {
  const kind = asset.kind === "hook" ? "hook" : "skill";
  const details = useRoute("showPackage", {
    kind,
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

  const data = details.data;
  const version =
    typeof data.version === "number"
      ? `v${data.version}`
      : String(data.version).slice(0, 12);

  if (asset.kind !== "hook") {
    return (
      <Section title="Published version">
        <Facts
          rows={[["Version", <span className="font-mono">{version}</span>]]}
        />
      </Section>
    );
  }

  return (
    <Tabs defaultValue="support" className="gap-4">
      <TabsList>
        <TabsTrigger value="support">Support</TabsTrigger>
        <TabsTrigger value="test">Test</TabsTrigger>
        <TabsTrigger value="adapt">Adapt</TabsTrigger>
      </TabsList>
      <TabsContent value="support" className="space-y-4">
        <Facts
          rows={[["Version", <span className="font-mono">{version}</span>]]}
        />
        <HookSupport
          compatibility={data.compatibility ?? []}
          events={data.events ?? {}}
        />
      </TabsContent>
      <TabsContent value="test">
        <HookTest asset={asset} details={data} />
      </TabsContent>
      <TabsContent value="adapt">
        <HookAdapt asset={asset} />
      </TabsContent>
    </Tabs>
  );
}

const supportTone: Record<string, "default" | "secondary" | "outline"> = {
  supported: "secondary",
  partial: "outline",
  unsupported: "outline",
};

function HookSupport({
  compatibility,
  events,
}: {
  compatibility: Compatibility[];
  events: Partial<Record<HookHarness, string[]>>;
}) {
  if (!compatibility.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No coding tool support declared.
      </p>
    );
  }

  return (
    <ul className="divide-y rounded-lg border">
      {compatibility.map((entry) => (
        <li key={entry.harness} className="space-y-1.5 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">
              {harnessShort[entry.harness]}
            </span>
            <Badge
              variant={supportTone[entry.status] ?? "outline"}
              className="capitalize"
            >
              {entry.status}
            </Badge>
          </div>
          {events[entry.harness]?.length ? (
            <p className="text-xs text-muted-foreground">
              Runs on {events[entry.harness]?.join(", ")}
            </p>
          ) : null}
          {entry.implementation?.notes ? (
            <p className="text-xs text-pretty">{entry.implementation.notes}</p>
          ) : null}
          {entry.runtimeIssue ? (
            <p className="text-xs text-warning">{entry.runtimeIssue}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type TestResult = Output<"testHook">;

function HookTest({
  asset,
  details,
}: {
  asset: WebAsset;
  details: PackageDetails;
}) {
  const runnable = (details.compatibility ?? []).filter(
    (c) => c.implementation,
  );

  const [harness, setHarness] = useState<HookHarness | null>(
    runnable[0]?.harness ?? null,
  );

  const eventsFor = harness ? (details.events?.[harness] ?? []) : [];
  const [event, setEvent] = useState<string | null>(null);
  const [input, setInput] = useState("{}");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  if (!runnable.length) {
    return (
      <p className="text-sm text-muted-foreground">
        This Hook has no implementation for any coding tool, so there is nothing
        to run.
      </p>
    );
  }

  const chosenEvent =
    event && eventsFor.includes(event) ? event : (eventsFor[0] ?? null);

  let jsonProblem: string | null = null;
  try {
    JSON.parse(input);
  } catch {
    jsonProblem = "The input must be valid JSON.";
  }

  const runTest = async () => {
    if (!harness || jsonProblem) {
      return;
    }

    const yes = await confirm({
      title: `Run ${asset.installedName} on this machine?`,
      description:
        "Testing runs the Hook's script in your shell, in BarnDog's working directory, with your environment. Only run Hooks you trust.",
      confirm: "Run it",
    });

    if (!yes) {
      return;
    }

    setRunning(true);
    setResult(null);
    try {
      setResult(
        await call("testHook", {
          name: asset.name,
          origin: asset.origin,
          harness,
          input,
          ...(chosenEvent ? { event: chosenEvent } : {}),
        }),
      );
    } catch (error) {
      toastError(error);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel>Coding tool</FieldLabel>
          <Select
            value={harness}
            onValueChange={(value) => {
              setHarness(value as HookHarness);
              setEvent(null);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue>
                {harness ? harnessShort[harness] : "Choose a tool"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {runnable.map((entry) => (
                <SelectItem key={entry.harness} value={entry.harness}>
                  {harnessShort[entry.harness]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>Event</FieldLabel>
          <Select
            value={chosenEvent}
            onValueChange={(value) => setEvent(value as string)}
          >
            <SelectTrigger className="w-full" disabled={!eventsFor.length}>
              <SelectValue placeholder="No events" />
            </SelectTrigger>
            <SelectContent>
              {eventsFor.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field data-invalid={jsonProblem ? true : undefined}>
        <FieldLabel htmlFor="hook-input">Input the tool sends</FieldLabel>
        <Textarea
          id="hook-input"
          value={input}
          spellCheck={false}
          rows={5}
          className="font-mono text-xs"
          onChange={(e) => setInput(e.target.value)}
        />
        <FieldDescription>
          {jsonProblem ??
            "The JSON the coding tool would pass on standard input."}
        </FieldDescription>
      </Field>
      <Button onClick={runTest} disabled={running || Boolean(jsonProblem)}>
        <PlayIcon data-icon="inline-start" />
        {running ? "Running…" : "Run test"}
      </Button>
      {result ? (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-medium">
            {result.timedOut ? "Timed out" : `Exited with ${result.exitCode}`}
            <span className="font-normal text-muted-foreground">
              {" "}
              · {result.event}
            </span>
          </p>
          {[
            ["Output", result.stdout],
            ["Errors", result.stderr],
          ].map(([label, text]) =>
            text ? (
              <div key={label}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <pre className="max-h-48 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-xs whitespace-pre-wrap">
                  {text}
                </pre>
              </div>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  );
}

function HookAdapt({ asset }: { asset: WebAsset }) {
  const adaptation = useRoute("adaptHook", {
    name: asset.name,
    origin: asset.origin,
  });

  if (adaptation.isPending) {
    return <DetailsSkeleton />;
  }

  if (adaptation.isError) {
    return <ErrorState error={adaptation.error} />;
  }

  const { prompt, targets, written } = adaptation.data;
  if (!prompt) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing to adapt: it already has settings for{" "}
        {written.map((h) => harnessShort[h]).join(", ") || "every tool you use"}
        .
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-pretty text-muted-foreground">
        It has settings for{" "}
        {written.map((h) => harnessShort[h]).join(", ") || "no tool"}. Give this
        prompt to a coding agent to write versions for{" "}
        {targets.map((h) => harnessShort[h]).join(", ")}.
      </p>
      <pre className="max-h-72 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap">
        {prompt}
      </pre>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void navigator.clipboard.writeText(prompt)}
      >
        <CopyIcon data-icon="inline-start" />
        Copy prompt
      </Button>
    </div>
  );
}

/** The published definition, wherever this version of the server reports it. */
function mcpDefinition(data: Output<"showMcp">) {
  if ("definition" in data && data.definition) {
    return data.definition;
  }

  if (
    "version" in data &&
    typeof data.version === "object" &&
    "definition" in data.version
  ) {
    return data.version.definition;
  }

  return undefined;
}

const signInLabels = {
  "native-oauth": "In each coding tool, through a browser",
  none: "None",
  environment: "With variables on this machine",
} as const;

function McpDetails({ asset }: { asset: WebAsset }) {
  const shown = useRoute("showMcp", { name: asset.name, origin: asset.origin });
  const run = useRun();

  if (shown.isPending) {
    return <DetailsSkeleton />;
  }

  if (shown.isError) {
    return (
      <ErrorState error={shown.error} retry={() => void shown.refetch()} />
    );
  }

  const data = shown.data;
  const definition = mcpDefinition(data);

  const variables = asset.variables ?? [];
  const kept = new Map(data.keptVariables.map((k) => [k.variable, k]));
  const unset = new Set(data.unsetVariables);

  return (
    <>
      {definition ? (
        <Section title="Server">
          <Facts
            rows={[
              [
                "Transport",
                definition.transport === "stdio"
                  ? "Local command (stdio)"
                  : "Streamable HTTP",
              ],
              definition.transport === "stdio"
                ? [
                    "Command",
                    <span className="font-mono text-xs">
                      {[definition.command, ...(definition.args ?? [])].join(
                        " ",
                      )}
                    </span>,
                  ]
                : [
                    "URL",
                    <span className="font-mono text-xs break-all">
                      {definition.url}
                    </span>,
                  ],
              ["Sign-in", signInLabels[definition.authentication]],
            ]}
          />
        </Section>
      ) : null}

      <Section title="Variables">
        {variables.length ? (
          <ul className="divide-y rounded-lg border">
            {variables.map((variable) => {
              const value = kept.get(variable);

              return (
                <li
                  key={variable}
                  className="flex items-center justify-between gap-3 px-3 py-2"
                >
                  <span className="font-mono text-xs">{variable}</span>
                  <VariableStatus
                    kept={value}
                    unset={unset.has(variable)}
                    className="text-xs"
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            It needs no variables.
          </p>
        )}
        {variables.length ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              navigate(
                `/variables?server=${encodeURIComponent(asset.installedName)}`,
              )
            }
          >
            Manage values
          </Button>
        ) : null}
      </Section>

      {definition?.authentication === "native-oauth" &&
      asset.harnesses.length ? (
        <Section title="Sign in">
          <p className="text-sm text-pretty text-muted-foreground">
            Each coding tool signs in on its own. Run this in a terminal for
            each tool:
          </p>
          <div className="space-y-2">
            {asset.harnesses.map((h) => (
              <CopyCommand
                key={h}
                command={`barndog mcp auth ${asset.name} --harness ${h}`}
              />
            ))}
          </div>
        </Section>
      ) : null}

      {asset.state === "available" ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() =>
            void run("sync", {}, { pending: "Syncing…", done: "Synced" })
          }
        >
          <SparklesIcon data-icon="inline-start" />
          Sync to apply changes
        </Button>
      )}
    </>
  );
}
