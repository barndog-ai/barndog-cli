import type { ReactNode } from "react";
import {
  IconBook,
  IconHome,
  IconKey,
  IconPackageImport,
  IconSettings,
  IconStack2,
  IconStethoscope,
  IconTerminal2,
} from "@tabler/icons-react";
import { KindIcon } from "./kind-icon";

/** Each page's icon, wherever the page is named: the sidebar, search and its own empty state. */
export const pageIcons = {
  "/": <IconHome aria-hidden />,
  "/skills": <KindIcon kind="skill" />,
  "/mcp": <KindIcon kind="mcp" />,
  "/hooks": <KindIcon kind="hook" />,
  "/sets": <IconStack2 aria-hidden />,
  "/knowledge": <IconBook aria-hidden />,
  "/tools": <IconTerminal2 aria-hidden />,
  "/variables": <IconKey aria-hidden />,
  "/adopt": <IconPackageImport aria-hidden />,
  "/doctor": <IconStethoscope aria-hidden />,
  "/settings": <IconSettings aria-hidden />,
} satisfies Record<string, ReactNode>;

export type PagePath = keyof typeof pageIcons;
