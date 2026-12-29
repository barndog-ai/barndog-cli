import { useQueryParam } from "./router";

/** How many rows a page can show; lists of up to the first size have no pages. */
export const pageSizes = [20, 50, 100] as const;

/**
 * The page and rows per page in the query string, kept to ones that exist: a
 * filter can leave fewer pages than the address says, and people edit addresses.
 */
export function usePaging() {
  const [pageText, setPage] = useQueryParam("page", "1");
  const [sizeText, setSize] = useQueryParam("rows", String(pageSizes[0]));
  const pageSize =
    pageSizes.find((size) => String(size) === sizeText) ?? pageSizes[0];

  const toFirstPage = () => setPage("1");

  return {
    toFirstPage,
    /** The rows of the current page, and the props that page through the rest. */
    pageOf<T>(items: readonly T[]) {
      const last = Math.max(1, Math.ceil(items.length / pageSize));
      const asked = Math.trunc(Number(pageText)) || 1;
      const page = Math.min(Math.max(1, asked), last);

      return {
        rows: items.slice((page - 1) * pageSize, page * pageSize),
        paging: {
          page,
          pageSize,
          total: items.length,
          onPage: (next: number) => setPage(String(next)),
          onPageSize: (size: number) => {
            setSize(String(size));
            toFirstPage();
          },
        },
      };
    },
  };
}
