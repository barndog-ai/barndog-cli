import { useMemo, useState } from "react";
import { BookOpenIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CopyCommand } from "@/components/copy-command";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Message } from "@/components/message";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Paginator } from "@/components/paginator";
import { SearchInput } from "@/components/search-input";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { byName, plural } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { useQueryParam } from "@/lib/router";
import { useLast } from "@/lib/use-last";
import { pageSizes, usePaging } from "@/lib/use-paging";

const accessLabels = { always: "Always", "on-demand": "On demand" } as const;

function DocumentSheet({
  name,
  onClose,
}: {
  name: string | null;
  onClose: () => void;
}) {
  const shown = useLast(name);

  return (
    <Sheet open={name !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 duration-300 ease-(--ease-drawer) data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {shown === null ? null : <DocumentContent key={shown} name={shown} />}
      </SheetContent>
    </Sheet>
  );
}

function DocumentContent({ name }: { name: string }) {
  const document = useRoute("knowledgeGet", { name });
  const content = document.data?.version.content;

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{name}</SheetTitle>
        <SheetDescription>{content?.description ?? " "}</SheetDescription>
        {content ? (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Badge variant="secondary">
              {content.accessMode === "always" ? "Always listed" : "On demand"}
            </Badge>
            {content.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
        ) : null}
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {document.isPending ? (
          <div className="space-y-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton
                key={i}
                className="h-4"
                style={{ width: `${90 - i * 12}%` }}
              />
            ))}
          </div>
        ) : null}
        {document.isError ? (
          <ErrorState
            error={document.error}
            retry={() => void document.refetch()}
          />
        ) : null}
        {document.isSuccess ? (
          <pre className="font-mono text-[13px] leading-relaxed whitespace-pre-wrap">
            {content?.markdown}
          </pre>
        ) : null}
      </div>
      <div className="border-t px-4 py-3">
        <p className="mb-1.5 text-xs text-muted-foreground">
          Agents read it with
        </p>
        <CopyCommand command={`barndog knowledge get ${name}`} />
      </div>
    </>
  );
}

/** Says sessions don't list knowledge, and turns that on. */
function KnowledgeOff() {
  const run = useRun();
  const [busy, setBusy] = useState(false);

  const turnOn = async () => {
    setBusy(true);
    await run(
      "setKnowledge",
      { enabled: true },
      {
        pending: "Turning on knowledge…",
        done: "Knowledge is listed at session start",
      },
    );

    setBusy(false);
  };

  return (
    <Notice
      title="Sessions don't list knowledge"
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void turnOn()}
        >
          Turn it on
        </Button>
      }
    >
      Agents can still read a document when asked to.
    </Notice>
  );
}

/** The files left out of the list, and what's wrong in each. */
function UnreadableDocuments({
  problems,
}: {
  problems: Output<"knowledgeList">["problems"];
}) {
  return (
    <Notice
      tone="warning"
      title={`${plural(problems.length, "document")} can't be read`}
    >
      <ul className="max-h-60 space-y-2 overflow-y-auto">
        {problems.map(({ path, reason }) => (
          <li key={path}>
            <span className="block font-mono text-xs leading-5 break-all text-foreground">
              {path}
            </span>
            <Message text={reason} />
          </li>
        ))}
      </ul>
    </Notice>
  );
}

export function KnowledgePage() {
  const list = useRoute("knowledgeList", {});
  const state = useAppState();
  const [query, setQuery] = useQueryParam("q", "");
  const [access, setAccess] = useQueryParam("access", "any");
  const { toFirstPage, pageOf } = usePaging();
  const [open, setOpen] = useQueryParam("doc", "");

  const documents = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

    return (list.data?.documents ?? [])
      .filter((d) => access === "any" || d.accessMode === access)
      .filter((d) =>
        terms.every((t) =>
          `${d.name} ${d.description} ${d.tags.join(" ")}`
            .toLowerCase()
            .includes(t),
        ),
      )
      .sort((a, b) => byName(a.name, b.name));
  }, [list.data?.documents, query, access]);

  const header = (
    <PageHeader
      title="Knowledge"
      description="Documents your coding agents can read. Each session sees the names and descriptions of “always” documents, and reads any document on demand."
    />
  );

  if (state.data?.workspace.mode === "local") {
    return (
      <>
        {header}
        <EmptyState
          icon={<BookOpenIcon />}
          title="A local folder can't hold knowledge yet"
        >
          Connect a Git repository or a BarnDog server to share documents with
          your coding agents.
          <CopyCommand
            command="barndog init"
            className="mx-auto mt-3 max-w-56 text-left"
          />
        </EmptyState>
      </>
    );
  }

  if (list.isPending) {
    return (
      <>
        {header}
        <TableSkeleton rows={6} />
      </>
    );
  }

  if (list.isError) {
    return (
      <>
        {header}
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      </>
    );
  }

  const { documents: all, problems } = list.data;
  const { rows, paging } = pageOf(documents);
  const always = all.filter((d) => d.accessMode === "always").length;

  return (
    <>
      {header}
      <div className="space-y-4">
        {state.data && !state.data.knowledge ? <KnowledgeOff /> : null}
        {problems.length ? <UnreadableDocuments problems={problems} /> : null}

        {all.length ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  toFirstPage();
                }}
                placeholder="Search knowledge…"
                className="w-full sm:w-72"
              />
              <ToggleGroup
                variant="outline"
                size="sm"
                value={[access]}
                onValueChange={(value: string[]) => {
                  setAccess(value[0] ?? "any");
                  toFirstPage();
                }}
                aria-label="Show"
              >
                <ToggleGroupItem value="any">All {all.length}</ToggleGroupItem>
                <ToggleGroupItem value="always">
                  Always {always}
                </ToggleGroupItem>
                <ToggleGroupItem value="on-demand">
                  On demand {all.length - always}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            {rows.length ? (
              <ul className="divide-y overflow-hidden rounded-xl border">
                {rows.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(d.name)}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {d.name}
                        </span>
                        <span className="line-clamp-2 text-sm text-muted-foreground">
                          {d.description}
                        </span>
                      </span>
                      <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">
                        {d.listedAtStart
                          ? "Listed at start"
                          : accessLabels[d.accessMode]}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                No document matches your search.
              </p>
            )}
            {documents.length > pageSizes[0] ? (
              <Paginator {...paging} noun="documents" />
            ) : (
              <p className="text-xs text-muted-foreground">
                {plural(documents.length, "document")}
              </p>
            )}
          </>
        ) : (
          <EmptyState icon={<BookOpenIcon />} title="No knowledge yet">
            Your workspace has no knowledge documents.
          </EmptyState>
        )}
      </div>
      <DocumentSheet name={open || null} onClose={() => setOpen("")} />
    </>
  );
}
