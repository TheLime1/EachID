import { AgentCard, Message, Role } from "@a2a-js/sdk";
import {
  ContentTypeNotSupportedError,
  ExtendedAgentCardNotConfiguredError,
  PushNotificationNotSupportedError,
  RequestMalformedError,
  TaskNotFoundError,
  UnsupportedOperationError,
} from "@a2a-js/sdk/errors";
import {
  type A2ARequestHandler,
  JsonRpcTransportHandler,
  ServerCallContext,
  validateVersion,
} from "@a2a-js/sdk/server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import card from "../../web/public/.well-known/agent-card.json";
import { documents } from "./public-documentation";

const agentCard = AgentCard.fromJSON(card);
const missingTask = (): never => {
  throw new TaskNotFoundError();
};
const noPush = (): never => {
  throw new PushNotificationNotSupportedError();
};
const noStreaming = (): never => {
  throw new UnsupportedOperationError("Streaming is unavailable");
};
const topics = [
  [/\b(openapi|schema|api reference)\b/i, "openapi"],
  [/\b(domain\w*|dns|txt)\b/i, "domains"],
  [/\b(invalid_target|redirect_uri)\b/i, "sign-in-help"],
  [/\b(eachid cloud|local (?:or|vs\.?|and) cloud|(?:local|cloud) (?:browser|task|benchmark|sign[ -]?in|sign[ -]?up)|request_browser_task)\b/i, "accounts"],
  [/\b(codex|mcp setup|connect\w* (?:to )?mcp)\b/i, "skill"],
  [/\b(eachid-accounts|sign[ -]?up|otp|verification link|(?:create|connect|link|verify) (?:an? |my |the )?(?:existing |new )?account|sign in to (?:my |an? )?existing account)\b/i, "accounts"],
  [/\b(oauth|auth\w*|sign[ -]?in|clerk|token\w*)\b/i, "authentication"],
  [/\b(mcp|skill)\b/i, "skill"],
  [
    /\b(overview|guide|start\w*|documentation|docs|agents?|inbox(?:es)?)\b/i,
    "overview",
  ],
] as const;

const blogUrl = "https://eachid.dev/blog";
const blogFallback = "Read EachID guides and comparisons at " + blogUrl;

function documentationHandler(
  readBlog: () => Promise<string>,
): A2ARequestHandler {
  let latest: Promise<string> | undefined;
  let refreshAt = 0;
  function guides() {
    if (!latest || Date.now() >= refreshAt) {
      refreshAt = Date.now() + 60_000;
      latest = readBlog().catch(() => blogFallback);
    }
    return latest;
  }
  return {
    getAgentCard: async () => agentCard,
    getAuthenticatedExtendedAgentCard: () => {
      throw new ExtendedAgentCardNotConfiguredError();
    },
    listTasks: async () => ({
      tasks: [],
      totalSize: 0,
      pageSize: 0,
      nextPageToken: "",
    }),
    getTask: missingTask,
    cancelTask: missingTask,
    sendMessageStream: noStreaming,
    resubscribe: noStreaming,
    createTaskPushNotificationConfig: noPush,
    getTaskPushNotificationConfig: noPush,
    listTaskPushNotificationConfigs: noPush,
    deleteTaskPushNotificationConfig: noPush,
    async sendMessage({ message, configuration, tenant }) {
      if (
        tenant ||
        !message ||
        message.role !== Role.ROLE_USER ||
        !message.messageId ||
        !message.parts.length
      )
        throw new RequestMalformedError(
          "Expected a user message with an ID and text parts",
        );
      if (message.taskId || message.referenceTaskIds.length)
        return missingTask();
      if (configuration?.taskPushNotificationConfig) return noPush();
      const modes = configuration?.acceptedOutputModes ?? [];
      if (
        modes.length &&
        !modes.some((m) => ["text/plain", "text/*", "*/*"].includes(m))
      )
        throw new ContentTypeNotSupportedError(
          "Supported output is text/plain",
        );
      const text = message.parts
        .map((part) => {
          if (
            part.content?.$case !== "text" ||
            (part.mediaType && part.mediaType !== "text/plain")
          )
            throw new ContentTypeNotSupportedError(
              "Supported input is text/plain",
            );
          return part.content.value;
        })
        .join(" ");
      const match = topics.find(([pattern]) => pattern.test(text));
      const answer = /\b(blog|comparisons?|alternatives?)\b/i.test(text)
        ? await guides()
        : match
          ? documents.get(match[1])!
          : "Available EachID documentation topics are overview, MCP setup, website accounts, authentication, domains and OpenAPI. Which would you like to read?";
      return Message.fromJSON({
        messageId: crypto.randomUUID(),
        contextId: message.contextId || crypto.randomUUID(),
        role: "ROLE_AGENT",
        parts: [{ text: answer, mediaType: "text/plain" }],
      });
    },
  };
}

const envelope = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number().int(), z.null()]),
  method: z.string().min(1),
  params: z.unknown().optional(),
});

export function documentationAgentRoutes(
  readBlog: () => Promise<string> = async () => blogFallback,
) {
  const transport = new JsonRpcTransportHandler(documentationHandler(readBlog));
  const app = new Hono();
  app.get("/.well-known/agent-card.json", (c) => {
    c.header("Cache-Control", "public, max-age=300");
    c.header("Access-Control-Allow-Origin", "*");
    return c.json(card);
  });
  app.use(
    "/a2a",
    cors({
      origin: "*",
      allowMethods: ["POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "A2A-Version"],
    }),
  );
  app.post("/a2a", async (c) => {
    if (
      c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    )
      return c.json({ error: "Expected application/json" }, 415);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
    }
    const request = envelope.safeParse(body);
    if (!request.success)
      return c.json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid request" },
      });
    const version =
      c.req.header("A2A-Version") || c.req.query("A2A-Version") || "0.3";
    // A2A negotiates major.minor. Specification patch releases share the same wire format.
    const requestedVersion = version.replace(/^(\d+\.\d+)\.\d+$/, "$1");
    try {
      validateVersion(requestedVersion, agentCard, "JSONRPC");
      const response = await transport.handle(
        request.data,
        new ServerCallContext({ requestedVersion }),
      );
      // Every advertised operation returns a single JSON reply. Streaming methods throw in the handler.
      if ("jsonrpc" in response) return c.json(response);
      throw new UnsupportedOperationError();
    } catch (error) {
      return c.json({
        jsonrpc: "2.0",
        id: request.data.id,
        error: JsonRpcTransportHandler.mapToJSONRPCError(error),
      });
    }
  });
  app.all("/a2a", (c) => {
    c.header("Allow", "POST, OPTIONS");
    return c.body(null, 405);
  });
  return app;
}
