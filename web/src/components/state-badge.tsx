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

/** A state as a coloured word; the tooltip says what it means. */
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
              "text-xs font-medium whitespace-nowrap",
              toneClass[tone],
              className,
            )}
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent>{help}</TooltipContent>
    </Tooltip>
  );
}
