/** Where this machine's assets come from, who is signed in, and how the page looks. */
import type { ReactNode } from "react";
import {
  IconDeviceDesktop,
  IconMoon,
  IconSun,
  type TablerIcon,
} from "@tabler/icons-react";
import { Skeleton } from "@/components/ui/skeleton";
import { CopyCommand } from "@/components/copy-command";
import { DetailsSkeleton, Facts } from "@/components/details";
import { ErrorState } from "@/components/load-state";
import { PageHeader } from "@/components/page-header";
import { useTheme, type Theme } from "@/components/theme-provider";
import { tildePath, type AppState } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { cn } from "@/lib/utils";

function Block({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-medium">{title}</h2>
        {description ? (
          <p className="text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** What to run in a terminal, and what it does. */
function Commands({ rows }: { rows: { does: string; command: string }[] }) {
  return (
    <ul className="divide-y rounded-xl border">
      {rows.map(({ does, command }) => (
        <li
          key={command}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
        >
          <span className="min-w-48 flex-1 text-sm">{does}</span>
          <CopyCommand command={command} className="w-full sm:w-72" />
        </li>
      ))}
    </ul>
  );
}

const mono = (text: string) => (
  <span className="font-mono text-xs break-all">{text}</span>
);

const roles: Record<string, string> = {
  organization_admin: "Organization admin",
};

function Account() {
  const account = useRoute("account", {});

  if (account.isPending) {
    return <DetailsSkeleton />;
  }

  if (account.isError) {
    return (
      <ErrorState error={account.error} retry={() => void account.refetch()} />
    );
  }

  const { server, organization, developer } = account.data;

  return (
    <Facts
      rows={[
        ["Organization", organization.name],
        ["Server", mono(server)],
        ["Signed in as", `${developer.name} (@${developer.slug})`],
        ["Role", roles[developer.role] ?? "Developer"],
      ]}
    />
  );
}

/** The Git repository and the local folder, whichever this machine uses. */
function sourceRows({ workspace, home }: AppState) {
  const rows: [string, ReactNode][] = [];
  if (workspace.mode === "git" && workspace.label) {
    rows.push(["Git repository", mono(workspace.label)]);
  }

  if (workspace.localFolder) {
    rows.push(["Local folder", mono(tildePath(workspace.localFolder, home))]);
  }

  return rows;
}

const changeSource = {
  does: "Use another organization, server, Git repository or folder",
  command: "barndog init",
};

function Workspace({ state }: { state: AppState }) {
  const cloud = state.workspace.mode === "cloud";
  const rows = sourceRows(state);

  return (
    <Block title="Workspace" description="Where your assets come from.">
      <div className="space-y-2 rounded-xl border p-4">
        {cloud ? <Account /> : null}
        {rows.length ? <Facts rows={rows} /> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        To change it, run a command in your terminal:
      </p>
      <Commands
        rows={
          cloud
            ? [
                changeSource,
                {
                  does: "Sign in again, or as someone else",
                  command: "barndog login --force",
                },
                { does: "Sign out", command: "barndog logout" },
              ]
            : [changeSource]
        }
      />
    </Block>
  );
}

const themes: { value: Theme; label: string; icon: TablerIcon }[] = [
  { value: "system", label: "System", icon: IconDeviceDesktop },
  { value: "light", label: "Light", icon: IconSun },
  { value: "dark", label: "Dark", icon: IconMoon },
];

function Appearance() {
  const { theme, setTheme } = useTheme();

  return (
    <Block title="Appearance">
      <div role="group" aria-label="Theme" className="flex flex-wrap gap-2">
        {themes.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={theme === value}
            onClick={() => setTheme(value)}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              theme === value && "border-primary/50 bg-primary/5",
            )}
          >
            <Icon aria-hidden className="size-4" />
            {label}
          </button>
        ))}
      </div>
    </Block>
  );
}

export function SettingsPage() {
  const state = useAppState();

  return (
    <>
      <PageHeader title="Settings" />
      <div className="max-w-3xl space-y-8">
        {state.isPending ? <Skeleton className="h-40 rounded-xl" /> : null}
        {state.isError ? (
          <ErrorState error={state.error} retry={() => void state.refetch()} />
        ) : null}
        {state.data ? <Workspace state={state.data} /> : null}
        <Appearance />
      </div>
    </>
  );
}
