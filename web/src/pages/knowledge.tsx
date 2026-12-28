import { useMemo, useState } from "react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CopyCommand } from "@/components/copy-command";
import {
  NoMatches,
  OpenableRow,
  RowTitle,
  SortHead,
} from "@/components/data-table";
import { FilterTabs } from "@/components/filter-tabs";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/load-state";
import { Message } from "@/components/message";
import { Notice } from "@/components/notice";
import { pageIcons } from "@/components/page-icon";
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

type Document = Output<"knowledgeList">["documents"][number];

const accessLabels = { always: "Always", "on-demand": "On demand" } as const;

const tabs = [
  { value: "any", label: "All" },
  { value: "always", label: accessLabels.always },
  { value: "on-demand", label: accessLabels["on-demand"] },
] as const;

type Access = (typeof tabs)[number]["value"];

type SortKey = "name" | "access";

const sorters: Record<SortKey, (a: Document, b: Document) => number> = {
  name: (a, b) => byName(a.name, b.name),
  access: (a, b) =>
    byName(accessLabels[a.accessMode], accessLabels[b.accessMode]) ||
    byName(a.name, b.name),
};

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
  const [accessParam, setAccess] = useQueryParam("access", "any");
  const [sort, setSort] = useQueryParam("sort", "name");
  const [direction, setDirection] = useQueryParam("dir", "asc");
  const { toFirstPage, pageOf } = usePaging();
  const [open, setOpen] = useQueryParam("doc", "");
  const sortKey: SortKey = sort === "access" ? "access" : "name";
  const access: Access =
    tabs.find((tab) => tab.value === accessParam)?.value ?? "any";

  const matching = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (list.data?.documents ?? []).filter((d) =>
      terms.every((t) =>
        `${d.name} ${d.description} ${d.tags.join(" ")}`
          .toLowerCase()
          .includes(t),
      ),
    );

    found.sort(sorters[sortKey]);
    if (direction === "desc") {
      found.reverse();
    }

    return found;
  }, [list.data?.documents, query, sortKey, direction]);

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
          icon={pageIcons["/knowledge"]}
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
  const withAccess = (value: Access) =>
    matching.filter((d) => value === "any" || d.accessMode === value);

  const documents = withAccess(access);
  const { rows, paging } = pageOf(documents);
  const tagged = all.some((d) => d.tags.length);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setDirection(direction === "asc" ? "desc" : "asc");
    } else {
      setSort(key);
      setDirection("asc");
    }
  };

  return (
    <>
      {header}
      <div className="space-y-4">
        {state.data && !state.data.knowledge ? <KnowledgeOff /> : null}
        {problems.length ? <UnreadableDocuments problems={problems} /> : null}

        {all.length ? (
          <div className="space-y-3">
            <FilterTabs
              label="Filter documents by access"
              tabs={tabs.map((tab) => ({
                ...tab,
                count: withAccess(tab.value).length,
              }))}
              active={access}
              onChange={(value) => {
                setAccess(value);
                toFirstPage();
              }}
            />
            <SearchInput
              value={query}
              onChange={(value) => {
                setQuery(value);
                toFirstPage();
              }}
              placeholder="Search knowledge"
              className="w-full sm:w-72"
            />
            <div className="overflow-hidden rounded-xl border">
              <Table className="table-fixed">
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <SortHead
                      sortKey="name"
                      current={sortKey}
                      direction={direction}
                      onSort={toggleSort}
                      className="pl-4"
                    >
                      Name
                    </SortHead>
                    <SortHead
                      sortKey="access"
                      current={sortKey}
                      direction={direction}
                      onSort={toggleSort}
                      className="w-28 sm:w-44"
                    >
                      Access
                    </SortHead>
                    {tagged ? (
                      <TableHead className="hidden w-48 md:table-cell">
                        Tags
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((d) => (
                    <OpenableRow key={d.id} onOpen={() => setOpen(d.name)}>
                      <TableCell className="min-w-0 py-2.5 pl-4">
                        <RowTitle title={d.name} onOpen={() => setOpen(d.name)}>
                          {d.description}
                        </RowTitle>
                      </TableCell>
                      <TableCell className="text-xs font-medium text-muted-foreground">
                        {accessLabels[d.accessMode]}
                      </TableCell>
                      {tagged ? (
                        <TableCell className="hidden truncate text-xs text-muted-foreground md:table-cell">
                          {d.tags.join(", ") || "—"}
                        </TableCell>
                      ) : null}
                    </OpenableRow>
                  ))}
                </TableBody>
              </Table>
              {!rows.length ? (
                <NoMatches
                  title="No documents match"
                  hint={
                    query
                      ? "Try another search, or clear it."
                      : `None are ${tabs.find((tab) => tab.value === access)?.label.toLowerCase()}.`
                  }
                  onClear={query ? () => setQuery("") : undefined}
                />
              ) : null}
            </div>
            {documents.length > pageSizes[0] ? (
              <Paginator {...paging} noun="documents" />
            ) : null}
          </div>
        ) : (
          <EmptyState icon={pageIcons["/knowledge"]} title="No knowledge yet">
            Your workspace has no knowledge documents.
          </EmptyState>
        )}
      </div>
      <DocumentSheet name={open || null} onClose={() => setOpen("")} />
    </>
  );
}
