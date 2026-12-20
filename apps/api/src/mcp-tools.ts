import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { accountService } from "@eachid/contracts";
import { type BrowserRun } from "@eachid/contracts/browser";
import { mcpTools, type ToolName } from "@eachid/contracts/mcp";
import { z } from "zod";
import { creditsExhausted } from "./cloud-usage";
import { signupVerification } from "./signup-verification";

export type Dispatch = (userId: string, request: Request, clientId?: string, tool?: string) => Promise<Response>;
type PrivateTool = Exclude<ToolName, "get_documentation" | "submit_feedback">;

class ToolInputError extends McpError {}

function parse<S extends z.ZodObject>(schema: S, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ToolInputError(ErrorCode.InvalidParams, "Invalid tool arguments");
  return result.data;
}

function withInboxUrl<T extends { id: string }>(row: T) {
  return {
    ...row,
    inboxUrl: "https://eachid.dev/workspace?view=Messages&inbox=" + row.id,
  };
}

class WorkspaceError extends Error {}

// REST also includes the target, mailbox, launch URL and internal failure details.
function taskProgress({ status, phase, retries, timings, credits, pendingCredits, credentialSaved }: BrowserRun) {
  return {
    status,
    phase,
    retries,
    timings,
    credentialSaved,
    credits, pendingCredits,
    reason: status === "failed" ? "Check the workspace for failure details"
      : null,
  };
}

// Only reviewed messages may cross the workspace boundary into an agent's context.
const operationFailed = "EachID could not complete this operation.";
const publicErrors = new Set([
  creditsExhausted,
  "This mailbox already has a saved login",
  "Select a Forward account by accountId",
  "Select an accountId locally with resolve_account_context before Cloud sign-in",
  "Select a mapped loginEmail with resolve_account_context before Cloud signup",
  "Check the forwarding address for this account",
  "Select an active Vault account for this website and mailbox",
  "An existing account cannot be used for signup",
  "This login is already registered. Use Local for a separate website username.",
  "Only Forward website tasks accept a selection",
  "Choose a different Forward account label",
  "Original email and account label require Forward",
  "This Forward login is already saved",
  "Select the existing registration by accountId",
  "Account not found",
  "Check the original email for this account",
  "Connect GitHub to enable forwarding",
  "Save a login address for this website in Vault first",
  "Only the Forward inbox color can be changed",
  "Provide the original login for the Forward inbox",
  "Activate Cloud at https://eachid.dev/workspace?view=Overview&plan=cloud",
  "Cloud subscription required",
  "Choose an active domain",
  "Supply one name or address per inbox",
  "Use an HTTPS website without credentials, query or fragment",
  "Use your local agent for this site",
  "Invalid inbox filters",
  "Identity not found",
  "This mailbox already has an account for this service",
  "This account is already in Vault",
  "Invalid service name or website",
  "No matching Vault login",
  "Password request unavailable",
  "Check password request status before continuing",
  "A sign-in is running. Wait for it to finish or cancel it first.",
  "Choose a verified domain in your workspace",
  "This GitHub prefix is already reserved",
  "Use your assigned GitHub prefix on eachid.email",
  "Invalid eachid.email mailbox name",
  "Verify this domain in your workspace first",
  "Verify the domain mail records before creating an inbox",
  "Use up to 41 letters, digits, dots, underscores or hyphens for the mailbox name",
  "Address already in use",
  "Message not found",
  "Idempotency-Key was used for a different agent request",
  "This agent was retired",
  "Provide a valid domain name",
  "Reserved managed inbox domain",
  "Domain not found",
  "Domain already claimed",
  "The expected TXT record was not found",
]);

export async function callWorkspaceTool(
  dispatch: Dispatch,
  userId: string,
  name: PrivateTool,
  input: unknown,
  signal?:AbortSignal,
) {
  // Only these paths can reach the internal router. Never forward client headers,
  // credentials, workspace IDs or arbitrary URLs.
  async function request<T = unknown>(
    path: string,
    method: "GET" | "POST" | "PATCH" = "GET",
    data?: unknown,
    key?: string,
  ): Promise<T> {
    const response = await dispatch(
      userId,
      new Request("https://api.eachid.dev/v1/" + path, {
        method, signal,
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
        response.status < 500 && publicErrors.has(failure?.error)
          ? failure.error
          : operationFailed,
      );
    }
    return response.json() as Promise<T>;
  }

  async function execute() {
    switch (name) {
      case "resolve_account_context":
      case "get_forwarding_setup": {
        const { service } = parse(mcpTools[name].schema, input);
        const key = service && accountService(service)?.key;
        if (service && !key?.includes(".")) throw new WorkspaceError("Invalid service name or website");
        const setup = await request<{
          destination: string;
          vaultLogin?: string;
          multipleAccounts?: boolean;
          sources: { email: string; services: string[]; provider: string; testedAt?: string }[];
        }>("forwarding" + (key ? "?service=" + encodeURIComponent(key) : ""));
        const matches = setup.sources.filter((row) => key && row.services.includes(key));
        const mapped = matches.length === 1 ? matches[0].email : null;
        const conflict =
          matches.length > 1 || !!(mapped && setup.vaultLogin && mapped !== setup.vaultLogin);
        if (name === "resolve_account_context") {
          const args = parse(mcpTools.resolve_account_context.schema, input);
          const directory = await request<{
            items: { id: string; email: string; isForwarding: boolean }[];
          }>("identities?page=1&q=" + encodeURIComponent(setup.destination));
          const inbox = directory.items.find((i) => i.isForwarding && i.email === setup.destination);
          if (!inbox) throw new WorkspaceError("Identity not found");
          type Match = {
            id: string;
            accountLabel: string | null;
            loginEmail: string | null;
            status: string;
            hasPassword: boolean;
          };
          const query = new URLSearchParams({ service: key!, inbox: inbox.id, size: "100" });
          if (args.accountId) query.set("id", args.accountId);
          if (args.loginEmail) query.set("loginEmail", args.loginEmail);
          const { items, total } = await request<{ items: Match[]; total: number }>("inventory?" + query);
          if (args.accountId && !items.length) throw new WorkspaceError("Account not found");
          const needsSelection = args.action !== "signup" && total > 1;
          const selected =
            (args.accountId || args.action !== "signup") && total === 1 ? items[0] : undefined;
          // A website can have several sources, and each address can have several
          // logins. A site mapping alone never picks an account from siblings.
          const explicit = args.loginEmail ?? selected?.loginEmail;
          const candidates = new Set(matches.map((row) => row.email));
          for (const row of items) if (row.loginEmail) candidates.add(row.loginEmail);
          const mismatch =
            !args.accountId &&
            !args.loginEmail &&
            selected?.loginEmail &&
            matches.length &&
            !matches.some((row) => row.email === selected.loginEmail);
          const onlyCandidate =
            candidates.size === 1 && total === items.length ? [...candidates][0] : null;
          const loginEmail = mismatch ? null : (explicit ?? onlyCandidate);
          const needsConfirmation = !loginEmail;
          const source = setup.sources.find((s) => s.email === loginEmail);
          return {
            service: key,
            identityId: inbox.id,
            deliveryEmail: setup.destination,
            deliveryType: "forwarded",
            loginEmail,
            needsSelection,
            needsConfirmation,
            sourceConfigured: !!source,
            accountId: selected?.id ?? null,
            availableEmails: [...(candidates.size ? candidates : setup.sources.map((row) => row.email))],
            deliveryTestedAt: source?.testedAt ?? null,
            verificationStrategy: "sequential",
            requestedAccounts: args.count,
            vaultSupportsMultipleAccounts: true,
            total,
            existingAccounts: items.map(({ id, accountLabel, loginEmail, status, hasPassword }) => ({
              accountId: id,
              accountLabel,
              loginEmail,
              status,
              hasPassword,
            })),
          };
        }
        return {
          ...setup,
          loginEmail: setup.multipleAccounts || conflict ? null : (setup.vaultLogin ?? mapped),
          conflict: conflict || undefined,
          setupUrl: "https://eachid.dev/workspace?view=Agents&forwarding=setup",
          guideUrl: "https://eachid.dev/docs#forwarding",
        };
      }
      case "check_account_mailboxes": {
        const args = parse(mcpTools[name].schema, input);
        const service = accountService(args.service);
        if (!service) throw new WorkspaceError("Invalid service name or website");
        const rows = await request<Array<{ identityId: string }>>(
          "vault?service=" + encodeURIComponent(service.key),
        );
        return { linkedMailboxIds: [...new Set(rows.map((row) => row.identityId))] };
      }
      case "list_vault_accounts": {
        const args = parse(mcpTools[name].schema, input);
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(args)) query.set(key, String(value));
        type Account = {
          id: string;
          vaultId: string | null;
          accountLabel?: string | null;
          identityId: string;
          service: string;
          status: string;
          method: string;
        };
        const { items, total } = await request<{
          items: Account[];
          total: number;
        }>("inventory?" + query);
        return {
          items: items.map(({ id, vaultId, identityId, service, status, method, accountLabel }) => ({
            ...(accountLabel ? { accountLabel } : {}),
            accountId: id,
            credentialId: vaultId,
            identityId,
            service,
            status,
            method,
          })),
          total,
        };
      }
      case "get_account_status":
      case "record_account": {
        type Summary = {
          id: string;
          isForwarding: boolean;
          method: string;
          status: string;
          hasPassword: boolean;
        };
        const args = parse(mcpTools[name].schema, input);
        const rows =
          name === "record_account"
            ? [await request<Summary>("inventory", "POST", args)]
            : (
                await request<{ items: Summary[] }>(
                  "inventory?" +
                    new URLSearchParams({
                      inbox: args.identityId,
                      service: args.service,
                      size: "2",
                      ...("accountId" in args && args.accountId ? { id: args.accountId } : {}),
                    }),
                )
              ).items;
        if (rows.length > 1) throw new WorkspaceError("Select a Forward account by accountId");
        const [row] = rows;
        return row
          ? {
              tracked: true,
              ...(row.isForwarding ? { accountId: row.id } : {}),
              method: row.method,
              status: row.status,
              hasPassword: row.hasPassword,
            }
          : { tracked: false };
      }
      case "save_account": {
        const args = parse(mcpTools[name].schema, input);
        const { id, identityId, label, accountId } = await request<{
          accountId: string;
          id: string;
          identityId: string;
          label: string;
        }>("vault", "POST", args);
        return {
          id,
          identityId,
          service: label,
          ...(args.loginEmail || args.accountLabel || args.accountId ? { accountId } : {}),
        };
      }
      case "request_password_change":
        return request("password-changes", "POST", parse(mcpTools[name].schema, input));
      case "get_password_change":
      case "find_recovery_email": {
        const { id } = parse(mcpTools[name].schema, input);
        return request("password-changes/" + id + (name === "find_recovery_email" ? "/mail" : ""));
      }
      case "update_password": {
        const { id, password } = parse(mcpTools[name].schema, input);
        return request("password-changes/" + id, "PATCH", { password });
      }
      case "list_identities": {
        const { q, page, verifySetup } = parse(mcpTools[name].schema, input);
        if (verifySetup) {
          const { total } = await request<{ total: number }>("identities?page=1");
          return { total };
        }
        if (q !== undefined || page !== undefined) {
          const params = new URLSearchParams({ page: String(page ?? 1), q: q ?? "" });
          const response = await request<{ items: { id: string }[]; total: number }>(
            "identities?" + params,
          );
          return { items: response.items.map(withInboxUrl), total: response.total };
        }
        return (await request<Array<{ id: string }>>("identities")).map(withInboxUrl);
      }
      case "provision_inboxes":
        return request("inboxes/provision", "POST", parse(mcpTools[name].schema, input));
      case "request_browser_task": {
        const run = await request<BrowserRun & { url: string }>(
          "browser",
          "POST",
          parse(mcpTools[name].schema, input),
        );
        return { id: run.id, ...(run.status === "pending" ? { url: run.url } : {}), ...taskProgress(run) };
      }
      case "get_browser_task":
      case "cancel_browser_task": {
        const { id } = parse(mcpTools[name].schema, input);
        const cancel = name === "cancel_browser_task";
        return taskProgress(
          await request<BrowserRun>("browser/" + id + (cancel ? "/cancel" : ""), cancel ? "POST" : "GET"),
        );
      }
      case "create_agent": {
        const { idempotencyKey, ...body } = parse(mcpTools[name].schema, input);
        return withInboxUrl(await request<{ id: string }>("agents", "POST", body, idempotencyKey));
      }
      case "update_agent": {
        const { id, name: label, color, icon } = parse(mcpTools[name].schema, input);
        if (!label && !color && !icon)
          throw new ToolInputError(ErrorCode.InvalidParams, "Supply a name, icon or color");
        return withInboxUrl(
          await request<{ id: string }>("identities/" + id, "PATCH", {
            name: label,
            agent: label,
            icon,
            color,
          }),
        );
      }
      case "wait_for_email":
        return request("messages/wait", "POST", parse(mcpTools[name].schema, input));
      case "list_messages":
      case "search_messages": {
        const args = parse(mcpTools[name].schema, input);
        const params = new URLSearchParams();
        if (args.before) params.set("before", args.before);
        if (args.inbox) params.set("inbox", args.inbox);
        if (args.originalRecipient) params.set("originalRecipient", args.originalRecipient);
        if ("query" in args && typeof args.query === "string") params.set("q", args.query);
        const messages = await request<Array<{ id: string }>>("messages?" + params);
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
    if (error instanceof ToolInputError) throw error;
    const text = error instanceof WorkspaceError ? error.message : operationFailed;
    return {
      isError: true,
      content: [{ type: "text" as const, text }],
    };
  }
}
