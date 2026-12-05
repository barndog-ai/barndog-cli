/**
 * ⌘K: jump to any page or asset, or run an action, from the keyboard. It's
 * opened many times a day, so it opens and closes without animation.
 */
import { useEffect } from "react";
import {
  ActivityIcon,
  FileIcon,
  PlusIcon,
  RefreshCwIcon,
  ArrowRightIcon,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { addRequest } from "./add-dialog";
import { StateBadge } from "./state-badge";
import { useRun } from "@/lib/actions";
import { createStore } from "@/lib/store";
import { kinds, kindList } from "@/lib/labels";
import { useAppState } from "@/lib/queries";
import { navigate } from "@/lib/router";
import { paletteScore } from "@/lib/palette-search";

export const paletteOpen = createStore(false);

const destinations = [
  { path: "/", label: "Overview" },
  { path: "/skills", label: "Skills" },
  { path: "/mcp", label: "MCP servers" },
  { path: "/hooks", label: "Hooks" },
  { path: "/sets", label: "Sets", workspaceOnly: true },
  { path: "/knowledge", label: "Knowledge", workspaceOnly: true },
  { path: "/tools", label: "Coding tools" },
  { path: "/variables", label: "MCP variables" },
  { path: "/adopt", label: "Adopt" },
  { path: "/doctor", label: "Doctor" },
];

export function CommandPalette() {
  const open = paletteOpen.use();
  const state = useAppState();
  const run = useRun();
  const local = state.data?.workspace.mode === "local";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        paletteOpen.set(!paletteOpen.get());
      }
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (action: () => void) => {
    paletteOpen.set(false);
    action();
  };

  const assets = (state.data?.assets ?? []).filter(
    (a) => a.state !== "removing",
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => paletteOpen.set(next)}
      title="Search BarnDog"
      description="Go to a page or asset, or run an action"
      className="animate-none! sm:max-w-xl"
    >
      <Command filter={paletteScore}>
        <CommandInput placeholder="Search pages, assets and actions…" />
        <CommandList className="max-h-96">
          <CommandEmpty>Nothing matches.</CommandEmpty>
          <CommandGroup heading="Actions">
            <CommandItem
              value="action-sync"
              label="Sync coding tools"
              onSelect={() =>
                go(
                  () =>
                    void run(
                      "sync",
                      {},
                      { pending: "Syncing your coding tools…", done: "Synced" },
                    ),
                )
              }
            >
              <RefreshCwIcon />
              Sync coding tools
            </CommandItem>
            {kindList.map((kind) => (
              <CommandItem
                key={kind}
                value={`action-add-${kind}`}
                label={`Add ${kinds[kind].one}`}
                onSelect={() => go(() => addRequest.set(kind))}
              >
                <PlusIcon />
                Add {kinds[kind].many}
              </CommandItem>
            ))}
            <CommandItem
              value="action-doctor"
              label="Run doctor checks"
              onSelect={() => go(() => navigate("/doctor"))}
            >
              <ActivityIcon />
              Run doctor checks
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Go to">
            {destinations
              .filter((d) => !(local && d.workspaceOnly))
              .map((d) => (
                <CommandItem
                  key={d.path}
                  value={`page-${d.path}`}
                  label={d.label}
                  onSelect={() => go(() => navigate(d.path))}
                >
                  <ArrowRightIcon />
                  {d.label}
                </CommandItem>
              ))}
          </CommandGroup>
          {assets.length ? (
            <CommandGroup heading="Assets">
              {assets.map((asset) => (
                <CommandItem
                  key={asset.id}
                  value={`asset-${asset.id}`}
                  label={asset.installedName}
                  keywords={[
                    asset.name,
                    kinds[asset.kind].one,
                    asset.origin,
                    asset.description,
                  ]}
                  onSelect={() =>
                    go(() =>
                      navigate(`${kinds[asset.kind].path}?asset=${asset.id}`),
                    )
                  }
                >
                  <FileIcon />
                  <span className="truncate">{asset.installedName}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {kinds[asset.kind].one}
                  </span>
                  <CommandShortcut className="tracking-normal">
                    <StateBadge state={asset.state} />
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
