import { useEffect } from "react";
import skill from "../../../../skills/eachid/SKILL.md?raw";

const setupTool = {
  name: "get_eachid_setup",
  description:
    "Read the public EachID setup skill, MCP endpoint, permissions and API links without signing in.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  async execute() {
    return { content: [{ type: "text", text: skill }] };
  },
};

const searchTool = {
  name: "search_eachid_docs",
  description:
    "Search public EachID guides and API resources. Do not send private data, credentials or email content.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", minLength: 1, maxLength: 200 } },
    required: ["query"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  async execute(
    input: { query?: unknown } | null,
    options?: { signal?: AbortSignal },
  ) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    if (!query || query.length > 200)
      return { error: "Enter a query of 1 to 200 characters." };
    for (const path of ["/.well-known/search", "/docs/search"]) {
      const url = new URL(path, window.location.origin);
      url.searchParams.set("q", query);
      try {
        const response = await fetch(url, {
          headers: {
            Accept:
              path === "/docs/search" ? "application/json" : "text/markdown",
          },
          credentials: "omit",
          redirect: "error",
          signal: options?.signal,
        });
        if (!response.ok) continue;
        const type = response.headers.get("Content-Type")?.split(";")[0];
        if (type === "application/json") {
          const data = await response.json();
          if (Array.isArray(data?.results)) return data;
        } else if (type === "text/markdown" || type === "text/plain") {
          const text = (await response.text()).trim();
          if (text && !/^# Search results\s+No results found\.?$/i.test(text))
            return { content: [{ type: "text", text }] };
        }
      } catch {
        options?.signal?.throwIfAborted();
      }
    }
    return { error: "Documentation search is unavailable." };
  },
};

interface BrowserModelContext {
  registerTool(
    tool: typeof searchTool | typeof setupTool,
    options: { signal: AbortSignal },
  ): Promise<void> | void;
  unregisterTool?(name: string): void;
}

export function PublicSearchTool() {
  useEffect(() => {
    const current = (
      document as Document & { modelContext?: BrowserModelContext }
    ).modelContext;
    const legacy = (
      navigator as Navigator & { modelContext?: BrowserModelContext }
    ).modelContext;
    const context = current ?? legacy;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    const tools = [setupTool, searchTool];
    for (const tool of tools) {
      try {
        Promise.resolve(
          context.registerTool(tool, { signal: controller.signal }),
        ).catch(() => {});
      } catch {
        // WebMCP can be disabled by the embedding document's browser permissions.
      }
    }
    return () => {
      controller.abort();
      if (!current)
        for (const tool of tools) legacy?.unregisterTool?.(tool.name);
    };
  }, []);
  return null;
}
