import type { ReactNode } from "react";
import { IconCheck, IconCirclePlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export type FilterOption = {
  value: string;
  label: string;
  count: number;
  icon?: ReactNode;
};

/** Past this many options a list is easier to search than to scan. */
const SEARCH_THRESHOLD = 7;

/**
 * A multi-select filter, as a button showing what's chosen. A short list is
 * a plain list; a long one gets a search box and scrolls.
 */
export function FilterMenu({
  title,
  options,
  selected,
  onChange,
}: {
  title: string;
  options: FilterOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  const chosen = new Set(selected);
  const toggle = (value: string) => {
    const next = new Set(chosen);
    if (next.has(value)) {
      next.delete(value);
    } else {
      next.add(value);
    }

    onChange([...next]);
  };

  const searchable = options.length > SEARCH_THRESHOLD;
  const labels = options
    .filter((option) => chosen.has(option.value))
    .map((option) => option.label);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn("border-dashed", chosen.size && "border-solid")}
          />
        }
      >
        <IconCirclePlus data-icon="inline-start" />
        {title}
        {labels.length ? (
          <>
            <Separator
              orientation="vertical"
              className="mx-0.5 h-3.5 data-vertical:self-center"
            />
            <span className="max-w-40 truncate font-normal text-muted-foreground">
              {labels.length > 2
                ? `${labels.length} selected`
                : labels.join(", ")}
            </span>
          </>
        ) : null}
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          {searchable ? (
            <CommandInput placeholder={`Search ${title.toLowerCase()}`} />
          ) : null}
          <CommandList>
            <CommandEmpty>No {title.toLowerCase()} match.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isChosen = chosen.has(option.value);

                return (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    onSelect={() => toggle(option.value)}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-4 place-items-center rounded-[4px] border border-input",
                        isChosen &&
                          "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {isChosen ? <IconCheck className="size-3" /> : null}
                    </span>
                    {option.icon}
                    <span className="min-w-0 flex-1 truncate">
                      {option.label}
                    </span>
                    <span
                      data-numeric
                      className="ml-auto text-xs text-muted-foreground"
                    >
                      {option.count}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {chosen.size ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value="__clear"
                    label="Clear filter"
                    onSelect={() => onChange([])}
                    className="justify-center text-center"
                  >
                    Clear filter
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
