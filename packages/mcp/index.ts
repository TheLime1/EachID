import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { listIdentities, productionApi, workspaceRequest } from "@eachid/sdk";
import { z } from "zod";
const server = new McpServer({ name: "eachid", version: "0.2.0" });
server.registerTool(
  "list_identities",
  {
    description:
      "List inbox addresses in the developer's personal EachID workspace. Give the user inboxUrl to open that inbox in their signed-in workspace.",
    annotations: { readOnlyHint: true },
  },
  async () => {
    const rows = await listIdentities(
      process.env.EACHID_API_URL || productionApi,
      process.env.EACHID_TOKEN || "",
    );
    return { content: [{ type: "text", text: JSON.stringify(rows) }] };
  },
);
function request<T>(path: string, method = "GET", data?: unknown) {
  return workspaceRequest<T>(
    process.env.EACHID_API_URL || productionApi,
    async () => process.env.EACHID_TOKEN || null,
    path,
    method,
    data,
  );
}
const asText = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
server.registerTool(
  "prepare_domain",
  {
    description:
      "Add or retrieve a domain in your personal workspace. Returns the TXT record, detected DNS provider and link to its settings. DNS changes are made separately at that provider.",
    inputSchema: { name: z.string().min(1).max(253) },
    annotations: { idempotentHint: true, destructiveHint: false },
  },
  async ({ name }) => {
    const domain = await request<{
      id: string;
      name: string;
      verifiedAt: string | null;
    }>("/v1/domains", "POST", { name });
    const setup = await request("/v1/domains/" + domain.id + "/setup");
    return asText({ domain, setup });
  },
);
server.registerTool(
  "verify_domain",
  {
    description:
      "Check public DNS for the workspace ownership record after publishing it. A successful response includes verifiedAt.",
    inputSchema: { id: z.uuid() },
    annotations: { idempotentHint: true },
  },
  async ({ id }) =>
    asText(await request("/v1/domains/" + id + "/verify", "POST")),
);
await server.connect(new StdioServerTransport());
