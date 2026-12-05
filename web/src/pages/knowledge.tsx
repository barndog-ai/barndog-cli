import { useMemo } from "react";
import { BookOpenIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Paginator } from "@/components/paginator";
import { SearchInput } from "@/components/search-input";
import { plural } from "@/lib/labels";
import { useAppState, useRoute } from "@/lib/queries";
import { navigate, useQueryParam } from "@/lib/router";

const PAGE_SIZE = 20;

const accessLabels = { always: "Always", "on-demand": "On demand" } as const;

function DocumentSheet({
  name,
  onClose,
}: {
  name: string;
  onClose: () => void;
}) {
  const document = useRoute(
    "knowledgeGet",
    { name },
    { enabled: Boolean(name) },
  );

  const content = document.data?.version.content;

  return (
    <Sheet open={Boolean(name)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 duration-300 ease-(--ease-drawer) sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle>{name}</SheetTitle>
          <SheetDescription>{content?.description ?? " "}</SheetDescription>
          {content ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Badge variant="secondary">
                {content.accessMode === "always"
                  ? "Always listed"
                  : "On demand"}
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
            <pre className="font-mono text-[13px] leading-relaxed whitespace-pre-wrap break-words">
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
      </SheetContent>
    </Sheet>
  );
}

export function KnowledgePage() {
  const list = useRoute("knowledgeList", {});
  const state = useAppState();
  const [query, setQuery] = useQueryParam("q", "");
  const [access, setAccess] = useQueryParam("access", "any");
  const [pageText, setPage] = useQueryParam("page", "1");
  const [rowsText, setRows] = useQueryParam("rows", String(PAGE_SIZE));
  const [open, setOpen] = useQueryParam("doc", "");

  const documents = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

    return (list.data ?? [])
      .filter((d) => access === "any" || d.accessMode === access)
      .filter((d) =>
        terms.every((t) =>
          `${d.name} ${d.description} ${d.tags.join(" ")}`
            .toLowerCase()
            .includes(t),
        ),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [list.data, query, access]);

  const header = (
    <PageHeader
      title="Knowledge"
      description="Documents your coding agents can read. Each session sees the names and descriptions of “always” documents, and reads any document on demand."
    />
  );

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

  const rows = Number(rowsText) || PAGE_SIZE;
  const lastPage = Math.max(1, Math.ceil(documents.length / rows));
  const page = Math.min(Math.max(1, Number(pageText) || 1), lastPage);
  const shown = documents.slice((page - 1) * rows, page * rows);
  const always = list.data.filter((d) => d.accessMode === "always").length;

  return (
    <>
      {header}
      <div className="space-y-4">
        {state.data && !state.data.knowledge ? (
          <Notice
            title="Sessions don't list knowledge"
            action={
              <button
                type="button"
                className="text-sm font-medium underline"
                onClick={() => navigate("/tools")}
              >
                Turn it on
              </button>
            }
          >
            Agents can still read a document when asked to.
          </Notice>
        ) : null}

        {list.data.length ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setPage("1");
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
                  setPage("1");
                }}
                aria-label="Show"
              >
                <ToggleGroupItem value="any">
                  All {list.data.length}
                </ToggleGroupItem>
                <ToggleGroupItem value="always">
                  Always {always}
                </ToggleGroupItem>
                <ToggleGroupItem value="on-demand">
                  On demand {list.data.length - always}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            {shown.length ? (
              <ul className="divide-y overflow-hidden rounded-xl border">
                {shown.map((d) => (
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
            {documents.length > PAGE_SIZE ? (
              <Paginator
                page={page}
                pageSize={rows}
                total={documents.length}
                noun="documents"
                onPage={(next) => setPage(String(next))}
                onPageSize={(size) => {
                  setRows(String(size));
                  setPage("1");
                }}
              />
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
      <DocumentSheet name={open} onClose={() => setOpen("")} />
    </>
  );
}
