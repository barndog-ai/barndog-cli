import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  IconBook,
  IconDeviceDesktop,
  IconHome,
  IconKey,
  IconMoon,
  IconPackageImport,
  IconSettings,
  IconStack2,
  IconStethoscope,
  IconSun,
  IconTerminal2,
} from "@tabler/icons-react";
import { CommandIcon, RefreshCwIcon } from "lucide-react";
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
import { KindIcon } from "@/components/kind-icon";
import { Logo, LogoMark } from "@/components/logo";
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
import { SettingsPage } from "@/pages/settings";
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
    items: [{ path: "/", label: "Overview", icon: <IconHome /> }],
  },
  {
    label: "Assets",
    items: [
      {
        path: "/skills",
        label: "Skills",
        icon: <KindIcon kind="skill" />,
        count: countOf("skill"),
        attention: attentionOf("skill"),
      },
      {
        path: "/mcp",
        label: "MCP servers",
        icon: <KindIcon kind="mcp" />,
        count: countOf("mcp"),
        attention: attentionOf("mcp"),
      },
      {
        path: "/hooks",
        label: "Hooks",
        icon: <KindIcon kind="hook" />,
        count: countOf("hook"),
        attention: attentionOf("hook"),
      },
      {
        path: "/sets",
        label: "Sets",
        icon: <IconStack2 />,
        shown: (state) => state.workspace.mode !== "local",
      },
      {
        path: "/knowledge",
        label: "Knowledge",
        icon: <IconBook />,
        shown: (state) => state.workspace.mode !== "local",
      },
    ],
  },
  {
    label: "This machine",
    items: [
      { path: "/tools", label: "Coding tools", icon: <IconTerminal2 /> },
      { path: "/variables", label: "MCP variables", icon: <IconKey /> },
      { path: "/adopt", label: "Adopt", icon: <IconPackageImport /> },
      { path: "/doctor", label: "Doctor", icon: <IconStethoscope /> },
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
  "/settings": () => <SettingsPage />,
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
  "/settings": "Settings",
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

const settingsItem: NavItem = {
  path: "/settings",
  label: "Settings",
  icon: <IconSettings />,
};

function AppSidebar() {
  const state = useAppState();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarLink
          to="/"
          className="flex h-10 items-center rounded-md px-2 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          <Logo className="h-6 group-data-[collapsible=icon]:hidden" />
          <LogoMark className="hidden h-6 group-data-[collapsible=icon]:block" />
        </SidebarLink>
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
        <SidebarMenu>
          <ThemeItem />
          <NavLink item={settingsItem} />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

const themeCycle = { system: "light", light: "dark", dark: "system" } as const;
const themeIcon = {
  system: <IconDeviceDesktop />,
  light: <IconSun />,
  dark: <IconMoon />,
};

const themeLabel = {
  system: "System theme",
  light: "Light theme",
  dark: "Dark theme",
};

function ThemeItem() {
  const { theme, setTheme } = useTheme();
  const tooltip = useCollapsedTooltip(themeLabel[theme]);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={tooltip}
        onClick={() => setTheme(themeCycle[theme])}
      >
        {themeIcon[theme]}
        <span>{themeLabel[theme]}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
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
          <span>Search</span>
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
