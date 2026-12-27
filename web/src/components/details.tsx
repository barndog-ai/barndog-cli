/** The pieces a detail panel is made of. */
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 self-center font-mono text-xs wrap-break-word">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A command or paths, set apart from the words around it; long lines wrap. */
export function CodeBlock({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2 font-mono text-xs break-all">
      {children}
    </div>
  );
}

export function DetailsSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}
