/** How an MCP server runs or is reached, its variables, and how to sign in to it. */
import { secretRefs } from "../../../src/harnesses/formats";
import { Button } from "@/components/ui/button";
import { CopyCommand } from "./copy-command";
import { DetailsSkeleton, Facts, Section } from "./details";
import { ErrorState } from "./load-state";
import { VariableStatus } from "./variable-status";
import type { Output } from "@/lib/api";
import type { WebAsset } from "@/lib/labels";
import { useRoute } from "@/lib/queries";
import { navigate } from "@/lib/router";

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

type Definition = NonNullable<ReturnType<typeof mcpDefinition>>;

const signInLabels: Record<Definition["authentication"], string> = {
  "native-oauth": "In each coding tool, through a browser",
  none: "None",
  environment: "With variables on this machine",
};

export function McpDetails({ asset }: { asset: WebAsset }) {
  const shown = useRoute("showMcp", { name: asset.name, origin: asset.origin });

  if (shown.isPending) {
    return <DetailsSkeleton />;
  }

  if (shown.isError) {
    return (
      <ErrorState error={shown.error} retry={() => void shown.refetch()} />
    );
  }

  const definition = mcpDefinition(shown.data);
  if (!definition) {
    return null;
  }

  return (
    <>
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
                  <span className="font-mono text-xs break-all">
                    {[definition.command, ...(definition.args ?? [])].join(" ")}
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
      <Variables asset={asset} definition={definition} details={shown.data} />
      {definition.authentication === "native-oauth" &&
      asset.harnesses.length ? (
        <Section title="Sign in">
          <p className="text-sm text-pretty text-muted-foreground">
            Each coding tool signs in on its own. Run this in a terminal for
            each tool:
          </p>
          <div className="space-y-2">
            {asset.harnesses.map((harness) => (
              <CopyCommand
                key={harness}
                command={`barndog mcp auth ${asset.name} --origin ${asset.origin} --harness ${harness}`}
              />
            ))}
          </div>
        </Section>
      ) : null}
    </>
  );
}

function Variables({
  asset,
  definition,
  details,
}: {
  asset: WebAsset;
  definition: Definition;
  details: Output<"showMcp">;
}) {
  const values = useRoute("mcpValues", {});
  // Values can be set for the servers the last sync recorded: the selected ones.
  const settable = values.data?.servers.some((s) => s.id === asset.id);
  const kept = new Map(details.keptVariables.map((k) => [k.variable, k]));
  const unset = new Set(details.unsetVariables);
  const variables = [
    ...new Set(Object.values(secretRefs(definition)).map((r) => r.secretRef)),
  ];

  if (!variables.length) {
    return (
      <Section title="Variables">
        <p className="text-sm text-muted-foreground">It needs no variables.</p>
      </Section>
    );
  }

  return (
    <Section title="Variables">
      <ul className="divide-y rounded-lg border">
        {variables.map((variable) => (
          <li
            key={variable}
            className="flex items-center justify-between gap-3 px-3 py-2"
          >
            <span className="min-w-0 truncate font-mono text-xs">
              {variable}
            </span>
            <VariableStatus
              kept={kept.get(variable)}
              unset={unset.has(variable)}
              className="shrink-0 text-xs"
            />
          </li>
        ))}
      </ul>
      {settable ? (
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
  );
}
