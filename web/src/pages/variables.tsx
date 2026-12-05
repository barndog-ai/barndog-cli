import { useState } from "react";
import { EyeIcon, EyeOffIcon, KeyRoundIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { Spinner } from "@/components/ui/spinner";
import { Choice } from "@/components/choice";
import { confirm } from "@/components/dialogs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SearchInput } from "@/components/search-input";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { plural, tildePath } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { VariableStatus } from "@/components/variable-status";

type Values = Output<"mcpValues">;

type Server = Values["servers"][number];

type Kept = Values["kept"][number];

type Change = Output<"keepMcpValue">;

/** Environment variable names, as shells accept them. */
const VARIABLE_NAME = /^[A-Z_]\w*$/i;

/** What the toast says once a value changed: where it went, or why the tools still have the old one. */
function changed(what: string, server: string) {
  return (output: Change) => {
    if (output.notWritten?.because === "disabled") {
      return `${what}. ${server} is disabled, so it's written once you enable it.`;
    }

    if (output.notWritten?.because === "sync-failed") {
      return `${what}, but the coding tools weren't updated: ${output.notWritten.message}`;
    }

    return what;
  };
}

/* ---------- Keep a value ---------- */

type Target = { server: Server; variable: string; kept?: Kept };

function KeepDialog({
  target,
  onClose,
}: {
  target: Target | null;
  onClose: () => void;
}) {
  const run = useRun();
  const [source, setSource] = useState<"value" | "from">(
    target?.kept?.from ? "from" : "value",
  );

  const [value, setValue] = useState("");
  const [from, setFrom] = useState(target?.kept?.from ?? "");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);

  const fromProblem =
    source === "from" && from && !VARIABLE_NAME.test(from)
      ? "Use letters, digits and underscores, not starting with a digit."
      : null;

  const ready =
    source === "value" ? value.length > 0 : Boolean(from) && !fromProblem;

  const save = async () => {
    if (!target || !ready) {
      return;
    }

    setBusy(true);
    const name = target.server.installedName;
    const done = await run(
      "keepMcpValue",
      {
        server: target.server.id,
        variable: target.variable,
        kept: source === "value" ? { value } : { from },
      },
      {
        pending: `Keeping ${target.variable} for ${name}…`,
        done: changed(
          source === "value"
            ? `Kept ${target.variable} for ${name}`
            : `${name} now reads ${target.variable} from ${from}`,
          name,
        ),
      },
    );

    setBusy(false);
    setValue("");
    if (done) {
      onClose();
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="font-mono">{target?.variable}</span> for{" "}
              {target?.server.installedName}
            </DialogTitle>
            <DialogDescription>
              BarnDog keeps it on this machine only, never uploads it, and
              writes it into each coding tool's entry for this server.
            </DialogDescription>
          </DialogHeader>
          <RadioGroup
            value={source}
            onValueChange={(next) =>
              setSource(next === "from" ? "from" : "value")
            }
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
                  autoFocus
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
              {target?.kept && !target.kept.from ? (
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
                autoFocus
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
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
          done: changed(
            `Forgot ${variable} for ${server.installedName}`,
            server.installedName,
          ),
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
  unset,
  home,
  onKeep,
}: {
  server: Server;
  kept: Kept[];
  unset: string[];
  home: string;
  onKeep: (target: Target) => void;
}) {
  const written = [...new Set(kept.flatMap((k) => k.writtenTo))];

  return (
    <section className="overflow-hidden rounded-xl border">
      <header className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-2.5">
        <h2 className="text-sm font-medium">{server.installedName}</h2>
        {server.installedName !== server.name ? (
          <span className="text-xs text-muted-foreground">
            published as {server.name}
          </span>
        ) : null}
        {server.enabled ? null : <Badge variant="outline">Disabled</Badge>}
        {unset.length ? (
          <span className="ml-auto text-xs font-medium text-warning">
            {plural(unset.length, "variable")} not set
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
            unset={unset.includes(variable)}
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
                          done: changed(
                            `${server.installedName} now uses the kept ${row.variable}`,
                            server.installedName,
                          ),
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
                onClick={() =>
                  void run(
                    "forgetUnassignedValue",
                    { variable: row.variable },
                    {
                      pending: `Forgetting ${row.variable}…`,
                      done: `Forgot the unassigned ${row.variable}`,
                    },
                  )
                }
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
    .sort((a, b) => a.installedName.localeCompare(b.installedName));

  const unsetOf = (server: Server) =>
    state.data?.assets.find((a) => a.id === server.id)?.unsetVariables ?? [];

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
                onChange={setQuery}
                placeholder="Search servers and variables…"
                className="sm:max-w-sm"
              />
            ) : null}
            {visible.map((server) => (
              <ServerCard
                key={server.id}
                server={server}
                kept={kept.filter((k) => k.assetId === server.id)}
                unset={unsetOf(server)}
                home={state.data?.home ?? ""}
                onKeep={setTarget}
              />
            ))}
            {!visible.length ? (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                No server or variable matches “{query}”.
              </p>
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
      <KeepDialog
        key={target ? `${target.server.id}/${target.variable}` : "none"}
        target={target}
        onClose={() => setTarget(null)}
      />
    </>
  );
}
