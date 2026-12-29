/** What a Hook supports, a test run of its scripts, and a prompt that adapts it to other tools. */
import { useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon, PlayIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { eventCommands } from "../../../src/features/hooks/commands";
import { DetailsSkeleton } from "./details";
import { confirm } from "./dialogs";
import { ErrorState } from "./load-state";
import { useShowError } from "@/lib/actions";
import { call, type Output } from "@/lib/api";
import { harnessShort, type WebAsset } from "@/lib/labels";
import { useRoute } from "@/lib/queries";
import { useCopy } from "@/lib/use-copy";

type PackageDetails = Output<"showPackage">;

type Compatibility = NonNullable<PackageDetails["compatibility"]>[number];

type HookHarness = Compatibility["harness"];

export function HookDetails({
  asset,
  details,
  version,
}: {
  asset: WebAsset;
  details: PackageDetails;
  /** The version these details are about, as the other kinds show it. */
  version: ReactNode;
}) {
  return (
    <Tabs defaultValue="support" className="gap-4">
      <TabsList>
        <TabsTrigger value="support">Support</TabsTrigger>
        <TabsTrigger value="test">Test</TabsTrigger>
        <TabsTrigger value="adapt">Adapt</TabsTrigger>
      </TabsList>
      <TabsContent value="support" className="space-y-4">
        {version}
        <HookSupport
          compatibility={details.compatibility ?? []}
          events={details.events ?? {}}
        />
      </TabsContent>
      <TabsContent value="test">
        <HookTest asset={asset} details={details} />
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

  const [event, setEvent] = useState<string | null>(null);
  const [handler, setHandler] = useState(1);
  const [input, setInput] = useState("{}");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const showError = useShowError();

  if (!runnable.length) {
    return (
      <p className="text-sm text-muted-foreground">
        This Hook has no implementation for any coding tool, so there is nothing
        to run.
      </p>
    );
  }

  const implementation = runnable.find(
    (entry) => entry.harness === harness,
  )?.implementation;

  const events = Object.keys(implementation?.events ?? {});
  const chosenEvent = event ?? events[0];
  const commands =
    implementation && chosenEvent
      ? eventCommands(implementation, chosenEvent)
      : [];

  let jsonProblem: string | null = null;
  try {
    JSON.parse(input);
  } catch {
    jsonProblem = "The input must be valid JSON.";
  }

  const runTest = async () => {
    if (!harness || !chosenEvent || jsonProblem) {
      return;
    }

    const yes = await confirm({
      title: `Run ${asset.installedName} on this machine?`,
      description:
        "A test runs the Hook's script for real, with your environment, in the folder you started barndog ui from. Only run Hooks you trust.",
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
          event: chosenEvent,
          handler,
        }),
      );
    } catch (error) {
      showError(error);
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
              setHandler(1);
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
            onValueChange={(value) => {
              setEvent(value as string);
              setHandler(1);
            }}
          >
            <SelectTrigger className="w-full" disabled={!events.length}>
              <SelectValue placeholder="No events" />
            </SelectTrigger>
            <SelectContent>
              {events.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      {commands.length > 1 ? (
        <Field>
          <FieldLabel>Command</FieldLabel>
          <Select
            value={String(handler)}
            onValueChange={(value) => setHandler(Number(value))}
          >
            <SelectTrigger className="w-full font-mono text-xs">
              <SelectValue>
                <span className="truncate">
                  {commands[handler - 1]?.command}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {commands.map(({ command }, index) => (
                <SelectItem
                  key={`${index}/${command}`}
                  value={String(index + 1)}
                  className="font-mono text-xs"
                >
                  {command}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            This event runs {commands.length} commands; a test runs one.
          </FieldDescription>
        </Field>
      ) : null}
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
      <Button
        onClick={() => void runTest()}
        disabled={running || !chosenEvent || Boolean(jsonProblem)}
      >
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
  const { copied, copy } = useCopy();
  const adaptation = useRoute("adaptHook", {
    name: asset.name,
    origin: asset.origin,
  });

  if (adaptation.isPending) {
    return <DetailsSkeleton />;
  }

  if (adaptation.isError) {
    return (
      <ErrorState
        error={adaptation.error}
        retry={() => void adaptation.refetch()}
      />
    );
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
      <Button variant="outline" size="sm" onClick={() => void copy(prompt)}>
        {copied ? (
          <CheckIcon data-icon="inline-start" className="text-success" />
        ) : (
          <CopyIcon data-icon="inline-start" />
        )}
        {copied ? "Copied" : "Copy prompt"}
      </Button>
    </div>
  );
}
