import type { ReactNode } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/** A row that folds its details away, with room for an action beside it. */
export function Disclosure({
  title,
  action,
  defaultOpen,
  className,
  children,
}: {
  title: ReactNode;
  /** Shown beside the title, folded or not. */
  action?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className={className}>
      <div className="flex items-center gap-3">
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              className="group/disclosure h-auto min-w-0 flex-1 justify-start gap-2 px-2 py-1.5 text-left whitespace-normal"
            />
          }
        >
          <IconChevronRight className="size-4 text-muted-foreground transition-transform duration-150 ease-(--ease-out) group-aria-expanded/disclosure:rotate-90" />
          <span className="min-w-0 flex-1">{title}</span>
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
