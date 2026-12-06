import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { identities } from "@eashid/contracts";
const server = new McpServer({ name: "eashid-demo", version: "0.1.0" });
server.registerTool(
  "list_demo_identities",
  { description: "List fictional identities from the static demo" },
  async () => ({
    content: [{ type: "text", text: JSON.stringify(identities) }],
  }),
);
await server.connect(new StdioServerTransport());
