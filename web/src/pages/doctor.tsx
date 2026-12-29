import {
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleAlertIcon,
  RotateCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/load-state";
import { FixSteps } from "@/components/fix-steps";
import { Message } from "@/components/message";
import { useRoute } from "@/lib/queries";
import { plural } from "@/lib/labels";
import type { Output } from "@/lib/api";
import { cn } from "@/lib/utils";

type Check = Output<"doctor">["checks"][number];

const statusIcon = {
  ok: <CheckCircle2Icon className="size-4 text-success" />,
  warn: <TriangleAlertIcon className="size-4 text-warning" />,
  fail: <CircleAlertIcon className="size-4 text-destructive" />,
};

function CheckItem({ check }: { check: Check }) {
  return (
    <li className="flex gap-3 px-4 py-3.5">
      <span className="mt-0.5 shrink-0">{statusIcon[check.status]}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-medium">{check.name}</p>
          <p className="text-sm text-pretty text-muted-foreground">
            <Message text={check.detail} />
          </p>
        </div>
        {check.rows?.length ? (
          <dl className="space-y-1 text-sm">
            {check.rows.map((row) => (
              <div key={row.label} className="flex flex-wrap gap-x-2">
                <dt className="font-medium">{row.label}</dt>
                <dd className="font-mono text-xs leading-5 text-muted-foreground">
                  {row.items.join(", ")}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {check.table?.length ? (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-xs">
              <tbody className="divide-y">
                {check.table.map((cells, index) => (
                  <tr key={index}>
                    {cells.map((cell, i) => (
                      <td
                        key={i}
                        className={cn("px-3 py-1.5", i === 0 && "font-medium")}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {check.status !== "ok" ? (
          <FixSteps fix={check.fix} command={check.command} linked />
        ) : null}
      </div>
    </li>
  );
}

export function DoctorPage() {
  const report = useRoute("doctor", {});

  const header = (
    <PageHeader
      title="Doctor"
      description="Checks configuration, coding tools, installed files and Hooks without changing anything, and says how to fix each problem."
      actions={
        <Button
          variant="outline"
          onClick={() => void report.refetch()}
          disabled={report.isFetching}
        >
          <RotateCwIcon
            data-icon="inline-start"
            className={report.isFetching ? "animate-spin" : undefined}
          />
          {report.isFetching ? "Checking…" : "Check again"}
        </Button>
      }
    />
  );

  if (report.isPending) {
    return (
      <>
        {header}
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      </>
    );
  }

  if (report.isError) {
    return (
      <>
        {header}
        <ErrorState error={report.error} retry={() => void report.refetch()} />
      </>
    );
  }

  const { checks, hooksMissingTools } = report.data;
  const problems = checks.filter((c) => c.status !== "ok");
  const passed = checks.filter((c) => c.status === "ok");

  return (
    <>
      {header}
      <div className="space-y-6">
        <div
          className={cn(
            "flex items-center gap-3 rounded-xl border px-4 py-3.5 text-sm",
            problems.length
              ? "border-warning/30 bg-warning/5"
              : "border-success/30 bg-success/5",
          )}
        >
          {problems.length ? statusIcon.warn : statusIcon.ok}
          <span className="font-medium">
            {problems.length
              ? `${plural(problems.length, "problem")} found`
              : "Everything looks good"}
          </span>
          <span className="text-muted-foreground">
            · {plural(passed.length, "check")} passed
          </span>
        </div>

        {problems.length ? (
          <ul className="divide-y overflow-hidden rounded-xl border">
            {problems.map((check, index) => (
              <CheckItem key={`${check.name}/${index}`} check={check} />
            ))}
          </ul>
        ) : null}

        {passed.length ? (
          <details className="group rounded-xl border" open={!problems.length}>
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium select-none group-open:border-b [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-4 text-muted-foreground transition-transform duration-200 ease-(--ease-out) group-open:rotate-90" />
              {plural(passed.length, "passing check")}
            </summary>
            <ul className="divide-y">
              {passed.map((check, index) => (
                <CheckItem key={`${check.name}/${index}`} check={check} />
              ))}
            </ul>
          </details>
        ) : null}

        {hooksMissingTools ? (
          <p className="text-sm text-muted-foreground">
            Tip: {plural(hooksMissingTools, "Hook")}{" "}
            {hooksMissingTools === 1 ? "has" : "have"} no version for one of
            your coding tools. Open it under Hooks and use Adapt to write one.
          </p>
        ) : null}
      </div>
    </>
  );
}
