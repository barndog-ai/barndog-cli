import { useState, type FormEvent } from "react";
import { EyeIcon, EyeOffIcon, KeyRoundIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { RadioGroup } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BusyButton } from "@/components/busy-button";
import { Choice } from "@/components/choice";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Paginator } from "@/components/paginator";
import { RequestDialog } from "@/components/request-dialog";
import { SearchInput } from "@/components/search-input";
import { useDialogRun, useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { byName, plural, tildePath } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { pageSizes, usePaging } from "@/lib/use-paging";
import { VariableStatus } from "@/components/variable-status";

type Values = Output<"mcpValues">;

type Server = Values["servers"][number];

type Kept = Values["kept"][number];

type Change = Output<"keepMcpValue">;

/** Environment variable names, as shells accept them. */
const VARIABLE_NAME = /^[A-Z_]\w*$/i;

/** Why the coding tools don't have a server's change yet, for its message. */
const notWritten =
  (server: string) =>
  ({ notWritten }: Change): string[] => {
    if (!notWritten) {
      return [];
    }

    if (notWritten.because === "disabled") {
      return [`${server} is disabled, so sync writes it once you enable it.`];
    }

    const { message, fix } = notWritten;

    return [
      `Your coding tools weren't updated: ${message}`,
      ...(fix ? [`Fix: ${fix}`] : []),
    ];
  };

/* ---------- Keep a value ---------- */

type Target = { server: Server; variable: string; kept?: Kept };

function KeepForm({
  target: { server, variable, kept },
  onDone,
}: {
  target: Target;
  onDone: () => void;
}) {
  const { busy, submit } = useDialogRun(onDone);
  const [source, setSource] = useState<"value" | "from">(
    kept?.from ? "from" : "value",
  );

  const [value, setValue] = useState("");
  const [from, setFrom] = useState(kept?.from ?? "");
  const [shown, setShown] = useState(false);
  const name = server.installedName;

  const fromProblem =
    source === "from" && from && !VARIABLE_NAME.test(from)
      ? "Use letters, digits and underscores, not starting with a digit."
      : null;

  const ready =
    source === "value" ? value.length > 0 : Boolean(from) && !fromProblem;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) {
      return;
    }

    void submit(
      "keepMcpValue",
      {
        server: server.id,
        variable,
        kept: source === "value" ? { value } : { from },
      },
      {
        pending: `Keeping ${variable} for ${name}…`,
        done:
          source === "value"
            ? `Kept ${variable} for ${name}`
            : `${name} now reads ${variable} from ${from}`,
        notes: notWritten(name),
      },
    );
  };

  return (
    <form className="contents" onSubmit={save}>
      <DialogHeader>
        <DialogTitle>
          <span className="font-mono">{variable}</span> for {name}
        </DialogTitle>
        <DialogDescription>
          BarnDog keeps it on this machine only, never uploads it, and writes it
          into each coding tool's entry for this server.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={source}
        onValueChange={(next) => setSource(next === "from" ? "from" : "value")}
      >
        <Choice
          id="keep-value"
          value="value"
          current={source}
          title="Keep a value"
          detail="Such as an API key. It isn't shown again."
        />
        <Choice
          id="keep-from"
          value="from"
          current={source}
          title="Read another variable"
          detail="Use a variable your shell already sets, under a different name."
        />
      </RadioGroup>
      {source === "value" ? (
        <Field>
          <FieldLabel htmlFor="keep-secret">Value</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="keep-secret"
              type={shown ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="font-mono"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label={shown ? "Hide value" : "Show value"}
                onClick={() => setShown(!shown)}
              >
                {shown ? <EyeOffIcon /> : <EyeIcon />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {kept && !kept.from ? (
            <FieldDescription>
              Replaces the value BarnDog keeps now.
            </FieldDescription>
          ) : null}
        </Field>
      ) : (
        <Field data-invalid={fromProblem ? true : undefined}>
          <FieldLabel htmlFor="keep-from-name">Variable to read</FieldLabel>
          <Input
            id="keep-from-name"
            value={from}
            placeholder="GITHUB_TOKEN"
            spellCheck={false}
            aria-invalid={fromProblem ? true : undefined}
            onChange={(event) => setFrom(event.target.value.trim())}
            className="font-mono"
          />
          <FieldDescription>
            {fromProblem ??
              "The coding tool reads it when it starts the server."}
          </FieldDescription>
        </Field>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          disabled={busy}
        >
          Cancel
        </Button>
        <BusyButton type="submit" busy={busy} disabled={!ready}>
          Save
        </BusyButton>
      </DialogFooter>
    </form>
  );
}

/* ---------- One server ---------- */

function VariableRow({
  server,
  variable,
  kept,
  unset,
  onKeep,
}: {
  server: Server;
  variable: string;
  kept: Kept | undefined;
  unset: boolean;
  onKeep: () => void;
}) {
  const run = useRun();

  const forget = async () => {
    const yes = await confirm({
      title: `Forget ${variable} for ${server.installedName}?`,
      description:
        "BarnDog deletes the value it keeps and takes it out of the coding tools. The server then reads the variable from your environment.",
      confirm: "Forget value",
      destructive: true,
    });

    if (yes) {
      await run(
        "forgetMcpValue",
        { server: server.id, variable },
        {
          pending: `Forgetting ${variable}…`,
          done: `Forgot ${variable} for ${server.installedName}`,
          notes: notWritten(server.installedName),
        },
      );
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
      <span className="min-w-0 basis-full truncate font-mono text-sm sm:flex-1 sm:basis-auto">
        {variable}
      </span>
      <VariableStatus
        kept={kept}
        unset={unset}
        className="flex-1 text-sm sm:flex-none"
      />
      <div className="flex gap-1">
        <Button variant="ghost" size="sm" onClick={onKeep}>
          {kept ? "Change…" : "Keep a value…"}
        </Button>
        {kept ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Forget ${variable}`}
            onClick={() => void forget()}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ServerCard({
  server,
  kept,
  home,
  onKeep,
}: {
  server: Server;
  kept: Kept[];
  home: string;
  onKeep: (target: Target) => void;
}) {
  const written = [...new Set(kept.flatMap((k) => k.writtenTo))];

  return (
    <section className="overflow-hidden rounded-xl border">
      <header className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-2.5">
        <h2 className="min-w-0 truncate text-sm font-medium">
          {server.installedName}
        </h2>
        {server.installedName !== server.name ? (
          <span className="text-xs text-muted-foreground">
            published as {server.name}
          </span>
        ) : null}
        {server.enabled ? null : <Badge variant="outline">Disabled</Badge>}
        {server.unset.length ? (
          <span className="ml-auto text-xs font-medium text-warning">
            {plural(server.unset.length, "variable")} not set
          </span>
        ) : null}
      </header>
      <ul className="divide-y">
        {server.variables.map((variable) => (
          <VariableRow
            key={variable}
            server={server}
            variable={variable}
            kept={kept.find((k) => k.variable === variable)}
            unset={server.unset.includes(variable)}
            onKeep={() =>
              onKeep({
                server,
                variable,
                kept: kept.find((k) => k.variable === variable),
              })
            }
          />
        ))}
      </ul>
      {written.length ? (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          Kept values are written into{" "}
          {written.map((file) => tildePath(file, home)).join(", ")}
        </p>
      ) : null}
    </section>
  );
}

/* ---------- Unassigned ---------- */

/** Values kept before values belonged to servers: give each to a server, or forget it. */
function Unassigned({ rows, servers }: { rows: Kept[]; servers: Server[] }) {
  const run = useRun();

  const forget = async (variable: string) => {
    const yes = await confirm({
      title: `Forget ${variable}?`,
      description:
        "BarnDog deletes the value it keeps. If nothing else holds it, you'll have to get it again.",
      confirm: "Forget value",
      destructive: true,
    });

    if (yes) {
      await run(
        "forgetUnassignedValue",
        { variable },
        {
          pending: `Forgetting ${variable}…`,
          done: `Forgot the unassigned ${variable}`,
        },
      );
    }
  };

  return (
    <Notice
      tone="warning"
      title={`${plural(rows.length, "kept value")} not assigned to a server`}
    >
      <p>
        An older BarnDog kept these for every server. Give each to the servers
        that use it, or forget it.
      </p>
      <ul className="mt-3 space-y-2">
        {rows.map((row) => {
          const users = servers.filter((s) =>
            s.variables.includes(row.variable),
          );

          return (
            <li
              key={row.variable}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="min-w-40 font-mono text-sm text-foreground">
                {row.variable}
              </span>
              {users.length ? (
                <Select
                  value={null}
                  onValueChange={(id) => {
                    const server = users.find((s) => s.id === id);
                    if (server) {
                      void run(
                        "assignKeptValue",
                        { server: server.id, variable: row.variable },
                        {
                          pending: `Giving ${row.variable} to ${server.installedName}…`,
                          done: `${server.installedName} now uses the kept ${row.variable}`,
                          notes: notWritten(server.installedName),
                        },
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-48 bg-background"
                    aria-label={`Give ${row.variable} to a server`}
                  >
                    <SelectValue>Give to a server…</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {users.map((server) => (
                      <SelectItem key={server.id} value={server.id}>
                        {server.installedName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-xs">No server uses it.</span>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void forget(row.variable)}
              >
                Forget
              </Button>
            </li>
          );
        })}
      </ul>
    </Notice>
  );
}

/* ---------- Page ---------- */

export function VariablesPage() {
  const values = useRoute("mcpValues", {});
  const state = useAppState();
  const [query, setQuery] = useQueryParam("server", "");
  const { toFirstPage, pageOf } = usePaging();
  const [target, setTarget] = useState<Target | null>(null);

  const header = (
    <PageHeader
      title="MCP variables"
      description="The environment variables your MCP servers read. BarnDog can keep a value on this machine, never uploaded, and write it into each coding tool for you."
    />
  );

  if (values.isPending) {
    return (
      <>
        {header}
        <TableSkeleton rows={6} />
      </>
    );
  }

  if (values.isError) {
    return (
      <>
        {header}
        <ErrorState error={values.error} retry={() => void values.refetch()} />
      </>
    );
  }

  const { servers, kept } = values.data;
  const withVariables = servers.filter((s) => s.variables.length);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = withVariables
    .filter((s) =>
      terms.every((t) =>
        `${s.installedName} ${s.name} ${s.variables.join(" ")}`
          .toLowerCase()
          .includes(t),
      ),
    )
    .sort((a, b) => byName(a.installedName, b.installedName));

  const { rows, paging } = pageOf(visible);
  const unassigned = kept.filter((k) => k.server === null);

  return (
    <>
      {header}
      <div className="space-y-4">
        {unassigned.length ? (
          <Unassigned rows={unassigned} servers={withVariables} />
        ) : null}

        {withVariables.length ? (
          <>
            {withVariables.length > 5 || query ? (
              <SearchInput
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  toFirstPage();
                }}
                placeholder="Search servers and variables…"
                className="sm:max-w-sm"
              />
            ) : null}
            {rows.map((server) => (
              <ServerCard
                key={server.id}
                server={server}
                kept={kept.filter((k) => k.assetId === server.id)}
                home={state.data?.home ?? ""}
                onKeep={setTarget}
              />
            ))}
            {!visible.length ? (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                No server or variable matches “{query}”.
              </p>
            ) : null}
            {visible.length > pageSizes[0] ? (
              <Paginator {...paging} noun="servers" />
            ) : null}
          </>
        ) : (
          <EmptyState
            icon={<KeyRoundIcon />}
            title="No MCP server reads a variable"
          >
            {servers.length
              ? "Your MCP servers take no environment variables or headers."
              : "Install an MCP server whose configuration refers to a variable, and it shows here."}
          </EmptyState>
        )}
      </div>
      <RequestDialog
        request={target}
        onClose={() => setTarget(null)}
        className="sm:max-w-lg"
        initialFocus="#keep-secret, #keep-from-name"
      >
        {(shown) => <KeepForm target={shown} onDone={() => setTarget(null)} />}
      </RequestDialog>
    </>
  );
}
