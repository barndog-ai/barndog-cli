import { cn } from "@/lib/utils";

/** Where an MCP server's variable gets its value: kept by BarnDog, another variable, or the environment. */
export function VariableStatus({
  kept,
  unset,
  className,
}: {
  kept: { from?: string } | undefined;
  /** Nothing on this machine sets it, or the variable it's read from. */
  unset: boolean;
  className?: string;
}) {
  if (kept?.from) {
    return (
      <span className={className}>
        Reads <span className="font-mono">{kept.from}</span>
        {unset ? (
          <span className="font-medium text-warning"> (not set)</span>
        ) : null}
      </span>
    );
  }

  if (kept) {
    return (
      <span className={cn("text-foreground", className)}>Kept by BarnDog</span>
    );
  }

  if (unset) {
    return (
      <span className={cn("font-medium text-warning", className)}>Not set</span>
    );
  }

  return (
    <span className={cn("text-muted-foreground", className)}>
      From your environment
    </span>
  );
}
