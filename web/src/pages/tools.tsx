import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { ToolLogo } from "@/components/tool-logo";
import { ErrorState } from "@/components/load-state";
import { confirm } from "@/components/dialogs";
import { useRun } from "@/lib/actions";
import { useAppState } from "@/lib/queries";
import { plural, tildePath, type Harness } from "@/lib/labels";

export function ToolsPage() {
  const state = useAppState();
  const run = useRun();
  const [busy, setBusy] = useState<string | null>(null);

  if (state.isPending) {
    return (
      <>
        <PageHeader title="Coding tools" />
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-18 rounded-xl" />
          ))}
        </div>
      </>
    );
  }

  if (state.isError) {
    return (
      <ErrorState error={state.error} retry={() => void state.refetch()} />
    );
  }

  const data = state.data;
  const installedIn = (id: Harness) =>
    data.assets.filter((a) => a.harnesses.includes(id)).length;

  const toggle = async (id: Harness, name: string, enable: boolean) => {
    if (!enable) {
      const count = installedIn(id);
      const yes = await confirm({
        title: `Stop managing ${name}?`,
        description: `BarnDog removes everything it installed in ${name}${count ? ` (${plural(count, "asset")})` : ""}, along with its own scripts and registrations there, and leaves ${name} alone from then on. Your selections are kept, so turning it back on restores them.`,
        confirm: `Stop managing ${name}`,
        destructive: true,
      });

      if (!yes) {
        return;
      }
    }

    setBusy(id);
    await run(
      "changeHarnesses",
      { change: enable ? "enable" : "disable", harnesses: [id] },
      {
        pending: `${enable ? "Setting up" : "Cleaning up"} ${name}…`,
        done: enable
          ? `BarnDog manages ${name}`
          : `BarnDog no longer manages ${name}`,
      },
    );

    setBusy(null);
  };

  const toggleKnowledge = async (enabled: boolean) => {
    setBusy("knowledge");
    await run(
      "setKnowledge",
      { enabled },
      {
        pending: enabled ? "Turning on knowledge…" : "Turning off knowledge…",
        done: enabled
          ? "Knowledge is listed at session start"
          : "Knowledge is off",
      },
    );

    setBusy(null);
  };

  return (
    <>
      <PageHeader
        title="Coding tools"
        description="BarnDog installs your Skills, MCP servers and Hooks in each tool it manages, even one it can't find yet. Turning one off removes what BarnDog put there and keeps your selections."
      />
      <ul className="divide-y overflow-hidden rounded-xl border">
        {data.harnesses.map((h) => {
          const switchId = `tool-${h.id}`;

          return (
            <li key={h.id} className="flex items-center gap-4 px-4 py-4">
              <ToolLogo tool={h.id} className="size-5" />
              <label
                htmlFor={switchId}
                className="min-w-0 flex-1 cursor-pointer"
              >
                <span className="block text-sm font-medium">{h.name}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {[
                    h.evidence
                      ? `Found at ${tildePath(h.evidence, data.home)}`
                      : "Not found on this machine",
                    h.enabled && installedIn(h.id)
                      ? `${plural(installedIn(h.id), "asset")} installed`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </label>
              <Switch
                id={switchId}
                checked={h.enabled}
                disabled={busy !== null}
                aria-label={`Manage ${h.name}`}
                onCheckedChange={(checked) =>
                  void toggle(h.id, h.name, checked)
                }
              />
            </li>
          );
        })}
      </ul>

      {data.workspace.mode !== "local" ? (
        <div className="mt-8 space-y-3">
          <h2 className="text-sm font-medium">Knowledge</h2>
          <div className="flex items-center gap-4 rounded-xl border px-4 py-4">
            <label
              htmlFor="knowledge-switch"
              className="min-w-0 flex-1 cursor-pointer"
            >
              <span className="block text-sm font-medium">
                List shared knowledge at session start
              </span>
              <span className="block text-sm text-muted-foreground">
                Each session sees the names and descriptions of “always”
                documents, and reads the rest on demand.
              </span>
            </label>
            <Switch
              id="knowledge-switch"
              checked={data.knowledge}
              disabled={busy !== null}
              onCheckedChange={(checked) => void toggleKnowledge(checked)}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
