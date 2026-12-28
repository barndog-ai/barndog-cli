import type { ReactNode } from "react";
import { IconAlertTriangle, IconRotateClockwise } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorText } from "@/lib/actions";
import { FixSteps } from "./fix-steps";
import { Message } from "./message";

/** What failed, how to fix it, and a retry. */
export function ErrorState({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  const { title, ...fix } = errorText(error);

  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-5"
    >
      <div className="flex max-w-full items-start gap-2.5">
        <IconAlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <p className="min-w-0 text-sm font-medium text-pretty">
          <Message text={title} />
        </p>
      </div>
      <FixSteps {...fix} linked className="self-stretch" />
      {retry ? (
        <Button variant="outline" size="sm" onClick={retry}>
          <IconRotateClockwise data-icon="inline-start" />
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Placeholder rows shaped like the table that's loading, so nothing jumps. */
export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="h-10 border-b bg-muted/40" />
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="flex h-12 items-center gap-4 border-b px-4 last:border-b-0"
        >
          <Skeleton className="size-4 rounded-sm" />
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="ml-auto h-3.5 w-20" />
          <Skeleton className="h-3.5 w-24" />
        </div>
      ))}
    </div>
  );
}

/** An empty page section: what would be here, and how to get some. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-14 text-center">
      <div className="grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-5">
        {icon}
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        {children ? (
          <div className="mx-auto max-w-sm text-sm text-pretty text-muted-foreground">
            {children}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  );
}
