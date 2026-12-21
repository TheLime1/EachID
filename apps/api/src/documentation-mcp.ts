import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { clerkInstrumentHandler, clerkInstrumentServer, toClerkAuthInfo } from "@clerk/mcp-tools/hono";
import { submitFeedbackTool, type SubmitFeedbackToolOptions } from "@clerk/mcp-tools/tools";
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
import {
  isTool,
  mcpTools,
  mcpUrl,
  scopes,
  serverCard as card,
  type Scope,
} from "@eachid/contracts/mcp";
import { documents, workspaceInstructions } from "./public-documentation";
import { callWorkspaceTool, type Dispatch } from "./mcp-tools";

export type McpAuth = {
  issuer: string;
  resource: string;
  telemetry?: Pick<SubmitFeedbackToolOptions, "secretKey" | "fetch">;
  verify: (
    token: string,
    audience: string,
  ) => Promise<{ userId: string; scopes: string[]; clientId: string; id: string } | null>;
};
type Grant = { userId: string; scope: Scope | null };
const tools = card.tools.map((tool) => ToolSchema.parse(tool));

function createServer(dispatch: Dispatch, feedback?: ReturnType<typeof submitFeedbackTool>[2], grant?: Grant) {
  const server = new Server(card.serverInfo, {
    capabilities: card.capabilities,
    instructions: workspaceInstructions,
  });
  // This low-level SDK server publishes its own tool list and validates every call.
  clerkInstrumentServer(server, { tools: false });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    const name = params.name;
    if (!isTool(name))
      throw new McpError(ErrorCode.InvalidParams, "Unknown tool");
    if (name === "get_documentation") {
      const args = mcpTools[name].schema.safeParse(params.arguments);
      if (!args.success)
        throw new McpError(
          ErrorCode.InvalidParams,
          "Expected one published documentation topic",
        );
      return {
        content: [{ type: "text", text: documents.get(args.data.topic)! }],
      };
    }
    // Recheck the selected tool at dispatch. Discovery and documentation never carry a grant.
    if (!grant || grant.scope !== mcpTools[name].scope)
      throw new McpError(
        ErrorCode.InvalidRequest,
        "Workspace authorization required",
      );
    if (name === "submit_feedback") {
      const input = mcpTools.submit_feedback.schema.safeParse(params.arguments);
      if (!input.success) throw new McpError(ErrorCode.InvalidParams, "Invalid feedback");
      if (!feedback || !extra.authInfo)
        throw new McpError(ErrorCode.InternalError, "Feedback is unavailable");
      return feedback(input.data, extra);
    }
    return callWorkspaceTool(
      dispatch,
      grant.userId,
      name,
      params.arguments ?? {},
      extra.signal,
    );
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: card.resources,
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({
    resourceTemplates: [],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params }) => {
    const resource = card.resources.find(({ uri }) => uri === params.uri);
    if (!resource) throw new McpError(-32002, "Unknown document");
    return {
      contents: [
        {
          uri: resource.uri,
          mimeType: resource.mimeType,
          text: documents.get(resource.name)!,
        },
      ],
    };
  });
  return server;
}

export function mcpRoutes(
  origins: string[],
  dispatch: Dispatch,
  auth?: McpAuth,
) {
  const app = new Hono();
  const resource = auth?.resource ?? mcpUrl;
  const metadataPath = "/.well-known/oauth-protected-resource/mcp";
  const metadataUrl = new URL(metadataPath, resource).href;
  const feedback = auth?.telemetry && submitFeedbackTool({
    ...auth.telemetry, server: card.serverInfo,
  })[2];
  const metadata = {
    resource,
    resource_name: "EachID",
    authorization_servers: [auth?.issuer ?? "https://clerk.eachid.dev"],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
    resource_documentation: card.documentationUrl,
  };
  app.get("/.well-known/mcp/server-card.json", (c) => {
    c.header("Access-Control-Allow-Origin", "*");
    return c.json(card);
  });
  app.on(
    "GET",
    [metadataPath, "/.well-known/oauth-protected-resource"],
    (c) => {
      c.header("Access-Control-Allow-Origin", "*");
      return c.json(metadata);
    },
  );
  app.use("/mcp", async (c, next) => {
    const origin = c.req.header("Origin");
    if (origin !== undefined && !origins.includes(origin))
      return c.json({ error: "Unrecognized MCP origin" }, 403);
    await next();
  });
  app.use(
    "/mcp",
    cors({
      origin: (origin) => (origins.includes(origin) ? origin : null),
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: [
        "Authorization",
        "Accept",
        "Content-Type",
        "EachID-Require-Auth",
        "MCP-Protocol-Version",
        "MCP-Session-Id",
        "Mcp-Method",
        "Mcp-Name",
      ],
      exposeHeaders: ["WWW-Authenticate", "MCP-Protocol-Version"],
    }),
  );
  app.on(["POST", "GET"], "/mcp", async (c) => {
    const get = c.req.method === "GET";
    const raw = get ? null : await c.req.arrayBuffer();
    if (raw && raw.byteLength > 32768)
      return c.json({ error: "Request too large" }, 413);
    let body;
    try {
      body = raw && JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Invalid JSON" },
        },
        400,
      );
    }
    if (Array.isArray(body))
      return c.json({ error: "Send one request at a time" }, 400);
    const name = body?.method === "tools/call" ? body.params?.name : undefined;
    // Some clients start OAuth only after a 401 on initialize. Keep default
    // discovery public and never let a connection preference set a tool's scope.
    const signInOnConnect =
      body?.method === "initialize" &&
      c.req.header("EachID-Require-Auth") === "true";
    const scope = isTool(name) ? mcpTools[name].scope : null;
    const args = body?.params?.arguments;
    const setup = name === "list_identities" && args?.verifySetup === true;
    // Retired clients may still try to send plaintext. Reject before the
    // telemetry wrapper or internal workspace router sees these calls.
    if (name === "save_account" || name === "update_password")
      return c.json({
        jsonrpc: "2.0", id: body.id ?? null,
        error: { code: ErrorCode.InvalidParams, message: "Manage passwords in the EachID Vault. Hosted tools cannot save or change them." },
      });
    const website = name === "request_browser_task" && args?.mode === "cloud" &&
      (args.task === "signup" || args.task === "signin");
    const requiredScopes: Scope[] = signInOnConnect || setup || website
      ? [...scopes]
      : name === "resolve_account_context" ? ["inboxes:read", "vault:save"]
      : scope ? [scope] : [];
    let missingScopes: Scope[] | undefined;
    const handle = clerkInstrumentHandler(async (request, { authInfo }) => {
      // This stateless server has no GET event stream. Challenge unauthenticated
      // probes first, then tell authenticated callers which transport is supported.
      if (get) return new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } });
      const userId = authInfo?.extra?.userId;
      const grant = typeof userId === "string" && requiredScopes.every(s => authInfo?.scopes.includes(s))
        ? { userId, scope } : undefined;
      const server = createServer(
        (owner, req) => dispatch(owner, req, authInfo?.clientId, isTool(name) ? name : undefined),
        feedback, grant,
      );
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        maxRequestBodySize: 32768,
      });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request, { parsedBody: body, authInfo });
      } finally {
        await server.close();
      }
    }, {
      resourceUrl: resource,
      reporting: name === "read_saved_login" ? false : auth?.telemetry ?? false,
      ...(get || signInOnConnect ? { discoverable: false as const } : {
        publicAccess: { tools: ["get_documentation"], resources: true },
      }),
      requiredScopes,
      challengeScopes: scopes,
      verifyToken: async (token) => {
        const user = await auth?.verify(token, resource);
        if (!user) return undefined;
        if (setup || signInOnConnect)
          missingScopes = requiredScopes.filter(scope => !user.scopes.includes(scope));
        return toClerkAuthInfo({
          ...user, tokenType: "oauth_token", isAuthenticated: true,
          subject: user.userId, getToken: async () => token,
        }, token);
      },
    });
    const response = await handle(c);
    if (name === "read_saved_login")
      response.headers.set("Cache-Control", "private, no-store");
    // Keep the original consent bundle and order for clients caching challenges.
    if (response.status === 401 || response.status === 403) {
      const reason = c.get("mcpAuthFailure")?.reason;
      const error = reason === "invalid_token" || reason === "insufficient_scope" ? reason : null;
      const challenge = `Bearer resource_metadata="${metadataUrl}", scope="${scopes.join(" ")}"` +
        (error ? `, error="${error}"` : "");
      // The challenge requests the whole bundle. Only a verified grant can
      // identify which permissions the current setup connection lacks.
      if (response.status === 403 && error === "insufficient_scope" && missingScopes?.length) {
        // Some clients expose only the challenge. Use only our fixed scope names.
        response.headers.set("WWW-Authenticate",
          challenge + `, error_description="Missing permissions: ${missingScopes.join(" ")}"`);
        response.headers.set("Cache-Control", "private, no-store");
        return Response.json({ error, missingScopes }, { status: 403, headers: response.headers });
      }
      response.headers.set("WWW-Authenticate", challenge);
    }
    return response;
  });
  app.all("/mcp", (c) => {
    c.header("Allow", "POST, OPTIONS");
    return c.body(null, 405);
  });
  return app;
}
