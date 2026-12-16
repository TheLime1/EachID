import { useEffect, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Popover, Select } from "radix-ui";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { AgentIcon } from "./agent-tag";
import type { Identity } from "./workspace-overview";

export type Connection = { api: string; getToken: TokenProvider };
type Page<T> = { items: T[]; total: number; shared?: number };
type Options = {
  size?: number;
  enabled?: boolean;
  params?: Record<string, string>;
  poll?: number;
};
export function usePage<T>(
  { api, getToken }: Connection,
  resource: "identities" | "messages" | "vault" | "history" | "inventory",
  options: Options = {},
) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const size = options.size ?? 25;
  useEffect(() => {
    if (search.trim() === term) return;
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [search, term]);
  const params = {
    ...options.params,
    page: String(page),
    size: String(size),
    q: term,
  };
  const request = useQuery({
    queryKey: [resource, params],
    queryFn: () =>
      workspaceRequest<Page<T>>(
        api,
        getToken,
        "/v1/" + resource,
        "GET",
        undefined,
        new URLSearchParams(params),
      ),
    enabled: options.enabled,
    placeholderData: keepPreviousData,
    refetchInterval: page === 1 ? (options.poll ?? false) : false,
  });
  const total = request.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  useEffect(() => {
    if (request.data && !request.isPlaceholderData && page > pages)
      setPage(pages);
  }, [page, pages, request.data, request.isPlaceholderData]);
  return {
    ...request,
    items: request.data?.items ?? [],
    total,
    search,
    setSearch,
    page,
    pages,
    setPage,
    size,
  };
}
type Listing = Pick<
  ReturnType<typeof usePage>,
  | "search"
  | "setSearch"
  | "page"
  | "pages"
  | "size"
  | "setPage"
  | "total"
  | "isPlaceholderData"
>;
export function SearchBox({
  list,
  label,
  placeholder,
}: {
  list: Listing;
  label: string;
  placeholder: string;
}) {
  return (
    <label className="mail-search">
      <Search size={16} />
      <input
        type="search"
        aria-label={label}
        maxLength={254}
        value={list.search}
        onChange={(e) => list.setSearch(e.target.value)}
        placeholder={placeholder}
      />
      {list.search && (
        <button
          type="button"
          aria-label={"Clear " + label}
          onClick={() => list.setSearch("")}
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
}
export function Pager({ list }: { list: Listing }) {
  const { page, pages, setPage, size, total } = list;
  if (pages <= 1) return null;
  return (
    <nav className="collection-pages" aria-label="Pagination">
      <span aria-live="polite">
        {((page - 1) * size + 1).toLocaleString()}–
        {Math.min(page * size, total).toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <button
        type="button"
        disabled={page === 1 || list.isPlaceholderData}
        aria-label="Previous page"
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      <input
        key={page}
        type="number"
        min={1}
        max={pages}
        defaultValue={page}
        aria-label="Page number"
        onBlur={(e) => {
          const n = e.target.valueAsNumber;
          if (Number.isInteger(n) && n >= 1 && n <= pages) setPage(n);
          else e.target.value = String(page);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        disabled={page === pages || list.isPlaceholderData}
        aria-label="Next page"
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </nav>
  );
}
export function AgentPicker({
  api,
  getToken,
  current,
  onChange,
  empty,
  service,
  label,
}: Connection & {
  current?: Identity;
  onChange: (i?: Identity) => void;
  empty: string;
  service?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const list = usePage<Identity & { linked?: boolean }>(
    { api, getToken },
    "identities",
    {
      params: service ? { forService: service } : undefined,
      enabled: open,
      size: 8,
    },
  );
  function choose(item?: Identity) {
    onChange(item);
    setOpen(false);
    list.setSearch("");
    list.setPage(1);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        className="secondary agent-selector"
        aria-label={label}
        title={current?.email}
      >
        {current && <AgentIcon agent={current} />}
        <span>{current?.name ?? empty}</span>
        <ChevronDown size={15} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="picker-popup"
          align="end"
          collisionPadding={12}
          sideOffset={6}
          aria-label={label}
        >
          <SearchBox
            list={list}
            label="Search mailboxes"
            placeholder="Find a name or address"
          />
          <div className="picker-items">
            <button type="button" onClick={() => choose()}>
              {empty}
              {!current && <Check size={15} />}
            </button>
            {list.items.map((i) => (
              <button
                type="button"
                disabled={
                  (i.linked && !i.isForwarding) ||
                  list.isPlaceholderData ||
                  (!!service && (list.isFetching || list.isError))
                }
                key={i.id}
                onClick={() => choose(i)}
              >
                <AgentIcon agent={i} />
                <span>
                  {i.name}
                  <small>
                    {i.email}
                    {i.isForwarding ? " · multiple accounts" : i.linked ? " · already linked" : ""}
                  </small>
                </span>
                {current?.id === i.id && <Check size={15} />}
              </button>
            ))}
            {!list.items.length && (
              <p role="status">
                {list.error
                  ? "Could not load mailboxes"
                  : list.isLoading
                    ? "Loading…"
                    : "No matching mailboxes"}
              </p>
            )}
          </div>
          <Pager list={list} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function Choice({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger className="secondary agent-selector" aria-label={label}>
        <Select.Value />
        <ChevronDown size={15} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          className="picker-popup picker-choices"
          sideOffset={6}
          collisionPadding={10}
        >
          <Select.Viewport>
            {items.map((i) => (
              <Select.Item key={i.value} value={i.value}>
                <Select.ItemText>{i.label}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={15} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

export type Layout = "list" | "grid";

export function useCollectionLayout(view: string) {
  // Panel is keyed by section. Only the layout preference is stored locally.
  const key = "eachid.layout." + view;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return localStorage.getItem(key) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  function changeLayout(next: Layout) {
    setLayout(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private browsing can disable storage. Switching still works.
    }
  }
  return { layout, changeLayout };
}
