import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export type FilterTab<T extends string> = {
  value: T;
  label: string;
  count: number;
  /** Colors the tab while it holds something, for what needs fixing. */
  warn?: boolean;
};

/** One choice among a few filters, each with how much it holds. */
export function FilterTabs<T extends string>({
  label,
  tabs,
  active,
  onChange,
}: {
  label: string;
  tabs: readonly FilterTab<T>[];
  active: T;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      size="sm"
      spacing={1}
      aria-label={label}
      className="flex-wrap"
      value={[active]}
      onValueChange={(value: string[]) => {
        // Pressing the active one again keeps it.
        const chosen = tabs.find((tab) => tab.value === value[0]);
        if (chosen) {
          onChange(chosen.value);
        }
      }}
    >
      {tabs.map((tab) => (
        <ToggleGroupItem
          key={tab.value}
          value={tab.value}
          className={cn(
            "gap-1.5 text-sm text-muted-foreground aria-pressed:text-foreground",
            tab.warn && tab.count > 0 && "text-warning!",
          )}
        >
          {tab.label}
          <span data-numeric className="text-xs text-muted-foreground">
            {tab.count}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
