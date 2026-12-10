import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { listIdentities, productionApi } from "@eachid/sdk";
const server = new McpServer({ name: "eachid", version: "0.2.0" });
server.registerTool(
  "list_identities",
  {
    description:
      "List the inbox identities in the signed-in user's active EachID organization.",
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
await server.connect(new StdioServerTransport());
