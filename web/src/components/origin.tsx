import {
  IconBuilding,
  IconDeviceLaptop,
  IconFolderCode,
  IconUser,
  IconUsersGroup,
  type TablerIcon,
} from "@tabler/icons-react";
import { cn } from "@/lib/utils";

/**
 * By the type an origin selector starts with. The platform has the same icons
 * for an organization, team and repository; it shows a person's picture, and
 * has no local folder.
 */
const icons: Partial<Record<string, TablerIcon>> = {
  org: IconBuilding,
  team: IconUsersGroup,
  repo: IconFolderCode,
  dev: IconUser,
  local: IconDeviceLaptop,
};

/** The icon for an origin such as `org`, `team/web` or `local`; none for a leftover's `—`. */
export function OriginIcon({
  origin,
  className,
}: {
  origin: string;
  className?: string;
}) {
  const Icon = icons[origin.split("/")[0] ?? ""];

  return Icon ? (
    <Icon
      aria-hidden
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    />
  ) : null;
}

/** An origin's icon and selector. */
export function Origin({ origin }: { origin: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <OriginIcon origin={origin} className="size-3.5" />
      <span className="truncate font-mono text-xs">{origin}</span>
    </span>
  );
}
