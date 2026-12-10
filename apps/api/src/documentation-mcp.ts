import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  ToolSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import card from "../../web/public/.well-known/mcp/server-card.json";
import { documents } from "./public-documentation";
const tool = ToolSchema.parse(card.tools[0]);
const toolArguments = z.strictObject({
  topic: z.enum(card.tools[0].inputSchema.properties.topic.enum),
});

function createDocumentationServer() {
  const server = new Server(card.serverInfo, { capabilities: card.capabilities });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [tool] }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    if (params.name !== tool.name)
      throw new McpError(ErrorCode.InvalidParams, "Unknown documentation tool");
    const args = toolArguments.safeParse(params.arguments);
    if (!args.success)
      throw new McpError(ErrorCode.InvalidParams, "Expected one published documentation topic");
    return { content: [{ type: "text", text: documents.get(args.data.topic)! }] };
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: card.resources }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params }) => {
    const resource = card.resources.find(({ uri }) => uri === params.uri);
    if (!resource) throw new McpError(-32002, "Documentation resource not found");
    return { contents: [{
      uri: resource.uri, mimeType: resource.mimeType, text: documents.get(resource.name)!,
    }] };
  });
  return server;
}

export function documentationRoutes(origins: string[]) {
  const app = new Hono();
  app.get("/.well-known/mcp/server-card.json", (c) => {
    c.header("Access-Control-Allow-Origin", "*");
    return c.json(card);
  });
  app.use("/mcp", async (c, next) => {
    const origin = c.req.header("Origin");
    if (origin !== undefined && !origins.includes(origin))
      return c.json({ error: "Unrecognized MCP origin" }, 403);
    await next();
  });
  app.use("/mcp", cors({
    origin: (origin) => origins.includes(origin) ? origin : null,
    allowMethods: ["POST", "OPTIONS"],
    allowHeaders: ["Accept", "Content-Type", "MCP-Protocol-Version"],
    maxAge: 600,
  }));
  app.post("/mcp", async (c) => {
    const server = createDocumentationServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 32 * 1024,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });
  app.all("/mcp", (c) => {
    c.header("Allow", "POST, OPTIONS");
    return c.body(null, 405);
  });
  return app;
}
