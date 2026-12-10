import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { identities } from "@eachid/contracts";
const server = new McpServer({ name: "eachid-demo", version: "0.1.0" });
server.registerTool(
  "list_demo_identities",
  { description: "List fictional identities from the static demo" },
  async () => ({
    content: [{ type: "text", text: JSON.stringify(identities) }],
  }),
);
await server.connect(new StdioServerTransport());
