import { Label } from "@/components/ui/label";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** One option of a RadioGroup, as a card with a title and what choosing it does. */
export function Choice({
  id,
  value,
  current,
  title,
  detail,
}: {
  id: string;
  value: string;
  current: string;
  title: string;
  detail: string;
}) {
  return (
    <Label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal transition-colors hover:bg-muted/50",
        current === value && "border-primary/50 bg-primary/5",
      )}
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-sm text-pretty text-muted-foreground">
          {detail}
        </span>
      </span>
    </Label>
  );
}
