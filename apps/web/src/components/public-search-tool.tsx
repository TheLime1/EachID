import { useEffect } from "react";

const searchTool = {
  name: "search_eachid_docs",
  description: "Search public EachID documentation for guides and API resources.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", minLength: 1, maxLength: 200 } },
    required: ["query"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  async execute(input: { query?: unknown } | null, options?: { signal?: AbortSignal }) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    if (!query || query.length > 200) return { error: "Enter a query of 1 to 200 characters." };
    const url = new URL("/.well-known/search", window.location.origin);
    url.searchParams.set("q", query);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      signal: options?.signal,
    });
    if (!response.ok) return { error: "Documentation search is unavailable." };
    return response.json();
  },
};

interface BrowserModelContext {
  registerTool(tool: typeof searchTool, options: { signal: AbortSignal }): Promise<void> | void;
  unregisterTool?(name: string): void;
}

export function PublicSearchTool() {
  useEffect(() => {
    const current = (document as Document & { modelContext?: BrowserModelContext }).modelContext;
    const legacy = (navigator as Navigator & { modelContext?: BrowserModelContext }).modelContext;
    const context = current ?? legacy;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    Promise.resolve(context.registerTool(searchTool, { signal: controller.signal })).catch(() => {
      // WebMCP can be disabled by the embedding document's browser permissions.
    });
    return () => {
      controller.abort();
      if (!current) legacy?.unregisterTool?.(searchTool.name);
    };
  }, []);
  return null;
}
