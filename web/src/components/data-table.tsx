/** What the page's tables share: sorting from a header, rows that open, and a search that finds nothing. */
import type { ReactNode } from "react";
import {
  IconArrowDown,
  IconArrowUp,
  IconSearchOff,
  IconSelector,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const directionIcons = { asc: IconArrowUp, desc: IconArrowDown };
const ariaSort = { asc: "ascending", desc: "descending" } as const;

export function SortHead<K extends string>({
  sortKey,
  current,
  direction,
  onSort,
  className,
  children,
}: {
  sortKey: K;
  current: K;
  direction: string;
  onSort: (key: K) => void;
  className?: string;
  children: ReactNode;
}) {
  const active = current === sortKey;
  const order = direction === "desc" ? "desc" : "asc";
  const Icon = active ? directionIcons[order] : IconSelector;

  return (
    <TableHead
      className={className}
      aria-sort={active ? ariaSort[order] : "none"}
    >
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onSort(sortKey)}
        className="-ml-2 px-2 text-sm"
      >
        {children}
        <Icon
          className={cn("size-3.5", !active && "text-muted-foreground/60")}
        />
      </Button>
    </TableHead>
  );
}

/** A row that opens its details wherever it's clicked, except on a control of its own. */
export function OpenableRow({
  selected,
  onOpen,
  children,
}: {
  selected?: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      className="group"
      onClick={(event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          event.currentTarget.contains(target) &&
          !target.closest("button, [role=checkbox], [role=menu]")
        ) {
          onOpen();
        }
      }}
    >
      {children}
    </TableRow>
  );
}

/** A row's name, which opens it from the keyboard too, over a line about it. */
export function RowTitle({
  title,
  onOpen,
  children,
}: {
  title: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <Button
        variant="link"
        onClick={onOpen}
        className="h-auto max-w-full justify-start border-0 p-0 text-foreground"
      >
        <span className="truncate">{title}</span>
      </Button>
      <p className="truncate text-xs text-muted-foreground">{children}</p>
    </>
  );
}

/** Takes the rows' place when the search or filters leave none. */
export function NoMatches({
  title,
  hint,
  onClear,
}: {
  title: string;
  hint: string;
  /** Undefined when there's no filter to clear. */
  onClear: (() => void) | undefined;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <IconSearchOff className="size-5 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      <p className="text-sm text-muted-foreground">{hint}</p>
      {onClear ? (
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
