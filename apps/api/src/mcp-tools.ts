import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { mcpTools, type ToolName } from "@eachid/contracts/mcp";
import { z } from "zod";
import { signupVerification } from "./signup-verification";

export type Dispatch = (userId: string, request: Request) => Promise<Response>;
type PrivateTool = Exclude<ToolName, "get_documentation">;

function parse<S extends z.ZodObject>(schema: S, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new McpError(ErrorCode.InvalidParams, "Invalid tool arguments");
  return result.data;
}

function withInboxUrl<T extends { id: string }>(row: T) {
  return {
    ...row,
    inboxUrl: "https://eachid.dev/workspace?view=Messages&inbox=" + row.id,
  };
}

class WorkspaceError extends Error {}

export async function callWorkspaceTool(
  dispatch: Dispatch,
  userId: string,
  name: PrivateTool,
  input: unknown,
) {
  // Only these paths can reach the internal router. Never forward client headers,
  // credentials, workspace IDs or arbitrary URLs.
  async function request<T = unknown>(
    path: string,
    method = "GET",
    data?: unknown,
    key?: string,
  ): Promise<T> {
    const response = await dispatch(
      userId,
      new Request("https://api.eachid.dev/v1/" + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
    );
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new WorkspaceError(
        response.status < 500 && typeof failure?.error === "string"
          ? failure.error
          : "EachID could not complete this operation.",
      );
    }
    return response.json() as Promise<T>;
  }

  async function execute() {
    switch (name) {
      case "list_identities": {
        parse(mcpTools[name].schema, input);
        return (await request<Array<{ id: string }>>("identities")).map(
          withInboxUrl,
        );
      }
      case "create_agent": {
        const { idempotencyKey, ...body } = parse(mcpTools[name].schema, input);
        return withInboxUrl(
          await request<{ id: string }>("agents", "POST", body, idempotencyKey),
        );
      }
      case "update_agent": {
        const { id, name: label, color } = parse(mcpTools[name].schema, input);
        if (!label && !color)
          throw new McpError(ErrorCode.InvalidParams, "Supply a name or color");
        return withInboxUrl(
          await request<{ id: string }>("identities/" + id, "PATCH", {
            name: label,
            agent: label,
            color,
          }),
        );
      }
      case "list_messages":
      case "search_messages": {
        const args = parse(mcpTools[name].schema, input);
        const params = new URLSearchParams();
        if (args.before) params.set("before", args.before);
        if (args.inbox) params.set("inbox", args.inbox);
        if ("query" in args && typeof args.query === "string")
          params.set("q", args.query);
        const messages = await request<Array<{ id: string }>>(
          "messages?" + params,
        );
        return {
          messages,
          nextBefore: messages.length === 200 ? messages.at(-1)?.id : null,
        };
      }
      case "read_message": {
        const { id } = parse(mcpTools[name].schema, input);
        return request("messages/" + id);
      }
      case "get_otp":
      case "get_verification_link": {
        const { id } = parse(mcpTools[name].schema, input);
        return signupVerification(name, await request("messages/" + id));
      }
      case "prepare_domain": {
        const args = parse(mcpTools[name].schema, input);
        const domain = await request<{ id: string }>("domains", "POST", args);
        return {
          domain,
          setup: await request("domains/" + domain.id + "/setup"),
        };
      }
      case "verify_domain": {
        const { id } = parse(mcpTools[name].schema, input);
        return request("domains/" + id + "/verify", "POST");
      }
    }
  }
  try {
    return {
      content: [
        { type: "text" as const, text: JSON.stringify(await execute()) },
      ],
    };
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error;
    return {
      isError: true,
      content: [{ type: "text" as const, text: error.message }],
    };
  }
}
