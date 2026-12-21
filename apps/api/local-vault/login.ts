import { accountService } from "@eachid/contracts";
import { EachID } from "../../../packages/sdk";
import { z } from "zod";

export const pairing = z.strictObject({
  token: z.string().regex(/^eid_vlt_[a-zA-Z0-9_-]{43}$/),
});

export const lookup = z.strictObject({
  service: z.string().trim().min(1).max(253).regex(/^[^:/@?#\\]+$/)
    .describe("Saved hostname or exact service label, without URL paths or parameters."),
  credentialId: z.uuid().optional().describe("Choose a specific login when the service has several."),
});

export async function withVault<T>(
  input: unknown,
  operation: (api: EachID) => Promise<T>,
  // Tests can supply a loopback server. The MCP interface has no origin option.
  origin?: string,
) {
  const { token } = pairing.parse(input);
  return operation(new EachID(token, origin));
}

export async function readLogin(api: EachID, input: z.infer<typeof lookup>) {
  const { service, credentialId } = lookup.parse(input);
  const target = accountService(service);
  if (!target) throw Error("Invalid service.");
  const { items, total } = await api.listVault({
    service: target.key, id: credentialId, size: 100,
  });
  const matches = items.filter(row => row.identityId &&
    accountService(row.label)?.key === target.key &&
    (!credentialId || row.id === credentialId));
  if (!matches.length) return { status: "No matching saved login." };
  if (matches.length !== 1 || total > items.length) {
    return {
      status: "Specify a credentialId for the requested account.",
      choices: matches.map(row => ({ credentialId: row.id, mailbox: row.mailbox?.email })),
    };
  }
  const row = matches[0]!;
  const result = await api.revealAccounts({
    credentialIds: [z.uuid().parse(row.id)], service: target.key, confirmPlaintext: true,
  });
  const login = result.items[0];
  // Verify the exact service and mailbox again before returning a login.
  if (result.items.length !== 1 || !login || login.id !== row.id ||
      login.identityId !== row.identityId || login.service !== row.label ||
      accountService(login.service)?.key !== target.key)
    throw Error("Login mismatch.");
  return { service: login.service, username: login.username, password: login.password };
}
