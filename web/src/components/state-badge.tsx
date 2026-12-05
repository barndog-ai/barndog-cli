import { cn } from "@/lib/utils";
import { states, type AssetState, type Tone } from "@/lib/labels";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const toneClass: Record<Tone, string> = {
  success: "text-success",
  info: "text-info",
  warning: "text-warning",
  danger: "text-destructive",
  neutral: "text-muted-foreground",
  muted: "text-muted-foreground/70",
};

const dotClass: Record<Tone, string> = {
  success: "bg-success",
  info: "bg-info",
  warning: "bg-warning",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground/60",
  muted: "border border-muted-foreground/50 bg-transparent",
};

/** A state as a coloured dot and its word; the tooltip says what it means. */
export function StateBadge({
  state,
  className,
}: {
  state: AssetState;
  className?: string;
}) {
  const { label, tone, help } = states[state];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap",
              toneClass[tone],
              className,
            )}
          />
        }
      >
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", dotClass[tone])}
        />
        {label}
      </TooltipTrigger>
      <TooltipContent>{help}</TooltipContent>
    </Tooltip>
  );
}
