import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  ActivityIcon,
  BlocksIcon,
  BookOpenIcon,
  CommandIcon,
  HomeIcon,
  KeyRoundIcon,
  LayersIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  RefreshCwIcon,
  SparklesIcon,
  SunIcon,
  ImportIcon,
  WebhookIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Dialogs } from "@/components/dialogs";
import { AddDialog } from "@/components/add-dialog";
import { CommandPalette, paletteOpen } from "@/components/command-palette";
import { Logo } from "@/components/logo";
import { PageLink } from "@/components/page-link";
import { useTheme } from "@/components/theme-provider";
import { useSync } from "@/lib/actions";
import { hasToken } from "@/lib/api";
import { readCookie } from "@/lib/cookies";
import { needsAttention, type AppState } from "@/lib/labels";
import { useAppState } from "@/lib/queries";
import { usePath } from "@/lib/router";
import { OverviewPage } from "@/pages/overview";
import { AssetsPage } from "@/pages/assets";
import { SetsPage } from "@/pages/sets";
import { ToolsPage } from "@/pages/tools";
import { VariablesPage } from "@/pages/variables";
import { AdoptPage } from "@/pages/adopt";
import { DoctorPage } from "@/pages/doctor";
import { KnowledgePage } from "@/pages/knowledge";
import { NotFoundPage, SessionEndedPage } from "@/pages/not-found";

type NavItem = {
  path: string;
  label: string;
  icon: ReactNode;
  count?: (state: AppState) => number | null;
  attention?: (state: AppState) => boolean;
  shown?: (state: AppState) => boolean;
};

const countOf = (kind: "skill" | "mcp" | "hook") => (state: AppState) =>
  state.assets.filter((a) => a.kind === kind && a.state !== "available").length;

const attentionOf = (kind: "skill" | "mcp" | "hook") => (state: AppState) =>
  state.assets.some((a) => a.kind === kind && needsAttention(a.state));

const navGroups: { label?: string; items: NavItem[] }[] = [
  {
    items: [{ path: "/", label: "Overview", icon: <HomeIcon /> }],
  },
  {
    label: "Assets",
    items: [
      {
        path: "/skills",
        label: "Skills",
        icon: <SparklesIcon />,
        count: countOf("skill"),
        attention: attentionOf("skill"),
      },
      {
        path: "/mcp",
        label: "MCP servers",
        icon: <PlugIcon />,
        count: countOf("mcp"),
        attention: attentionOf("mcp"),
      },
      {
        path: "/hooks",
        label: "Hooks",
        icon: <WebhookIcon />,
        count: countOf("hook"),
        attention: attentionOf("hook"),
      },
      {
        path: "/sets",
        label: "Sets",
        icon: <LayersIcon />,
        shown: (state) => state.workspace.mode !== "local",
      },
      {
        path: "/knowledge",
        label: "Knowledge",
        icon: <BookOpenIcon />,
        shown: (state) => state.workspace.mode !== "local",
      },
    ],
  },
  {
    label: "This machine",
    items: [
      { path: "/tools", label: "Coding tools", icon: <BlocksIcon /> },
      { path: "/variables", label: "MCP variables", icon: <KeyRoundIcon /> },
      { path: "/adopt", label: "Adopt", icon: <ImportIcon /> },
      { path: "/doctor", label: "Doctor", icon: <ActivityIcon /> },
    ],
  },
];

const pages: Record<string, () => ReactNode> = {
  "/": () => <OverviewPage />,
  "/skills": () => <AssetsPage key="skill" kind="skill" />,
  "/mcp": () => <AssetsPage key="mcp" kind="mcp" />,
  "/hooks": () => <AssetsPage key="hook" kind="hook" />,
  "/sets": () => <SetsPage />,
  "/knowledge": () => <KnowledgePage />,
  "/tools": () => <ToolsPage />,
  "/variables": () => <VariablesPage />,
  "/adopt": () => <AdoptPage />,
  "/doctor": () => <DoctorPage />,
};

const pageTitles: Record<string, string> = {
  "/": "Overview",
  "/skills": "Skills",
  "/mcp": "MCP servers",
  "/hooks": "Hooks",
  "/sets": "Sets",
  "/knowledge": "Knowledge",
  "/tools": "Coding tools",
  "/variables": "MCP variables",
  "/adopt": "Adopt",
  "/doctor": "Doctor",
};

/**
 * A label for an icon-only sidebar. The tooltip's `hidden` loses to its own
 * display class, so it's left out rather than hidden while expanded.
 */
function useCollapsedTooltip(label: string) {
  const { state, isMobile } = useSidebar();

  return state === "collapsed" && !isMobile ? label : undefined;
}

/** A link in the sidebar, which covers the page on a phone until one is chosen. */
function SidebarLink({ to, ...props }: ComponentProps<typeof PageLink>) {
  const { setOpenMobile } = useSidebar();

  return (
    <PageLink {...props} to={to} onNavigate={() => setOpenMobile(false)} />
  );
}

function NavLink({ item, state }: { item: NavItem; state?: AppState }) {
  const path = usePath();
  const tooltip = useCollapsedTooltip(item.label);
  const active = path === item.path;
  const count = state && item.count ? item.count(state) : null;
  const attention = state && item.attention ? item.attention(state) : false;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={tooltip}
        render={<SidebarLink to={item.path} />}
      >
        {item.icon}
        <span>{item.label}</span>
      </SidebarMenuButton>
      {count !== null ? (
        <SidebarMenuBadge data-numeric className="text-muted-foreground">
          {attention ? (
            <span
              role="img"
              aria-label="Needs attention"
              className="mr-1.5 inline-block size-1.5 rounded-full bg-warning"
            />
          ) : null}
          {count}
        </SidebarMenuBadge>
      ) : null}
    </SidebarMenuItem>
  );
}

function workspaceText(state: AppState) {
  const { mode, label } = state.workspace;
  if (mode === "local") {
    return "Local folder";
  }

  return label ?? (mode === "git" ? "Git repo" : "Cloud Workspace");
}

function AppSidebar() {
  const state = useAppState();

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<SidebarLink to="/" />}>
              {/* The button sizes its icons for a normal row. */}
              <Logo className="size-8!" />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-semibold">BarnDog</span>
                <span className="truncate text-xs text-muted-foreground">
                  {state.data ? workspaceText(state.data) : "Loading…"}
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((group, index) => (
          <SidebarGroup key={group.label ?? index}>
            {group.label ? (
              // Folded, the label is invisible but lies over the icon above it.
              <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none">
                {group.label}
              </SidebarGroupLabel>
            ) : null}
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items
                  .filter(
                    (item) =>
                      !item.shown || (state.data && item.shown(state.data)),
                  )
                  .map((item) => (
                    <NavLink key={item.path} item={item} state={state.data} />
                  ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <ThemeMenu />
      </SidebarFooter>
    </Sidebar>
  );
}

const themeCycle = { system: "light", light: "dark", dark: "system" } as const;
const themeIcon = {
  system: <MonitorIcon />,
  light: <SunIcon />,
  dark: <MoonIcon />,
};

const themeLabel = {
  system: "System theme",
  light: "Light theme",
  dark: "Dark theme",
};

function ThemeMenu() {
  const { theme, setTheme } = useTheme();
  const tooltip = useCollapsedTooltip(themeLabel[theme]);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={tooltip}
          onClick={() => setTheme(themeCycle[theme])}
        >
          {themeIcon[theme]}
          <span>{themeLabel[theme]}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function SyncButton() {
  const sync = useSync();
  const [syncing, setSyncing] = useState(false);

  const start = async () => {
    setSyncing(true);
    await sync();
    setSyncing(false);
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            onClick={start}
            disabled={syncing}
          />
        }
      >
        <RefreshCwIcon
          data-icon="inline-start"
          className={syncing ? "animate-spin" : undefined}
        />
        {syncing ? "Syncing…" : "Sync"}
      </TooltipTrigger>
      <TooltipContent>
        Install, update and remove what your selection says, in every coding
        tool
      </TooltipContent>
    </Tooltip>
  );
}

/** The palette opens with either key; its hint shows the one people use here. */
const onMac = /mac|iphone|ipad/i.test(navigator.platform);

function Header() {
  const path = usePath();

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur supports-backdrop-filter:bg-background/70">
      <SidebarTrigger className="-ml-1" />
      <Separator
        orientation="vertical"
        className="mr-1 h-4 data-vertical:self-center"
      />
      <p className="truncate text-sm font-medium">
        {pageTitles[path] ?? "Not found"}
      </p>
      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="hidden w-56 justify-between text-muted-foreground sm:inline-flex"
          onClick={() => paletteOpen.set(true)}
        >
          <span>Search…</span>
          <KbdGroup>
            <Kbd>{onMac ? <CommandIcon className="size-3" /> : "Ctrl"}</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        </Button>
        <SyncButton />
      </div>
    </header>
  );
}

/** Where shadcn's sidebar notes `false` once folded; it never reads it back. */
const SIDEBAR_COOKIE = "sidebar_state";

export function App() {
  const path = usePath();
  const page = pages[path];

  useEffect(() => {
    document.title = `${pageTitles[path] ?? "Not found"} · BarnDog`;
    window.scrollTo(0, 0);
  }, [path]);

  if (!hasToken()) {
    return <SessionEndedPage />;
  }

  return (
    <SidebarProvider defaultOpen={readCookie(SIDEBAR_COOKIE) !== "false"}>
      <AppSidebar />
      <SidebarInset>
        <Header />
        {/* SidebarInset is the page's <main>. */}
        <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {page ? page() : <NotFoundPage />}
        </div>
      </SidebarInset>
      <CommandPalette />
      <Dialogs />
      <AddDialog />
    </SidebarProvider>
  );
}
