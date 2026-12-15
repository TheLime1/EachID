import { createHash, createHmac, randomBytes } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

export type OutlookConfig = { clientId: string; clientSecret: string; frontendOrigin: string };
// Construct from the owner's assigned prefix and saved connection, never request parameters.
type Binding = { workspaceId: string; destination: string; disconnect?: string };
type Send = (url: string, init: RequestInit) => Promise<Response>;
const oauth = "https://login.microsoftonline.com/consumers/oauth2/v2.0/";
const graph = "https://graph.microsoft.com/v1.0/me";
const rules = graph + "/mailFolders/inbox/messageRules";
// Graph documents Read for listing rules and ReadWrite for creating/deleting them.
const scope = ["User.Read", "MailboxSettings.Read", "MailboxSettings.ReadWrite"]
  .map(permission => "https://graph.microsoft.com/" + permission).join(" ");

function callback(config: OutlookConfig, binding: Binding) {
  const origin = URL.parse(config.frontendOrigin);
  if (!origin || origin.href !== origin.origin + "/" ||
      !(origin.protocol === "https:" || (origin.protocol === "http:" && origin.hostname === "localhost")) ||
      !config.clientId.trim() || !config.clientSecret.trim() || !binding.workspaceId ||
      !/^[a-z0-9_-]{1,39}\.forward@eachid\.email$/.test(binding.destination) ||
      (binding.disconnect !== undefined && !z.email().safeParse(binding.disconnect).success))
    throw new HTTPException(503, { message: "Outlook forwarding is unavailable" });
  return origin.origin + "/workspace";
}

// The public state is random. Its database digest alone cannot derive the verifier.
function verifier(config: OutlookConfig, binding: Binding, state: string) {
  return createHmac("sha256", config.clientSecret)
    .update(JSON.stringify(["eachid:outlook:v1", state, binding.workspaceId, binding.destination, binding.disconnect]))
    .digest("base64url");
}

export const outlookDigest = (state: string) => createHash("sha256").update(state).digest("hex");

export function startOutlook(config: OutlookConfig, binding: Binding) {
  const state = "eachid-outlook-" + randomBytes(32).toString("base64url");
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callback(config, binding),
    response_type: "code",
    response_mode: "fragment",
    prompt: "select_account",
    scope,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier(config, binding, state)).digest("base64url"),
  });
  return { url: oauth + "authorize?" + params, digest: outlookDigest(state), expiresAt: new Date(Date.now() + 600_000) };
}

const recipient = z.object({ emailAddress: z.object({ address: z.string() }) });
const rule = z.object({
  id: z.string().min(1).max(1024),
  displayName: z.string(),
  isEnabled: z.boolean(),
  isReadOnly: z.boolean().optional(),
  hasError: z.boolean().optional(),
  actions: z.object({
    redirectTo: z.array(recipient).nullish(),
    forwardTo: z.array(recipient).nullish(),
    forwardAsAttachmentTo: z.array(recipient).nullish(),
  }).passthrough(),
  conditions: z.record(z.string(), z.unknown()).nullish(),
  exceptions: z.record(z.string(), z.unknown()).nullish(),
});
const page = z.object({ value: z.array(rule), "@odata.nextLink": z.string().optional() });
const isEmpty = (obj: Record<string, unknown> | null | undefined) =>
  Object.entries(obj ?? {}).every(([key, value]) => key.startsWith("@odata.") ||
    value == null || value === false || (Array.isArray(value) && !value.length));

async function syncRule(binding: Binding, request: Send) {
  const name = "EachID - " + binding.destination;
  const all = [];
  let url: string | undefined = rules;
  for (let i = 0; url && i < 20; i++) {
    // Only reuse a pagination query on the original endpoint, never forward a bearer elsewhere.
    if (url !== rules && !url.startsWith(rules + "?")) throw new Error();
    const result = page.parse(await (await request(url, { method: "GET" })).json());
    all.push(...result.value);
    url = result["@odata.nextLink"];
  }
  if (url) throw new Error();

  const candidates = all.filter(r => r.displayName === name ||
    [r.actions.redirectTo, r.actions.forwardTo, r.actions.forwardAsAttachmentTo].some(list =>
      list?.some(item => {
        const address = item.emailAddress.address.toLowerCase();
        // Don't silently copy the same mailbox into two EachID workspaces.
        return address === binding.destination || (!binding.disconnect && address.endsWith(".forward@eachid.email"));
      })));
  const conflict = new HTTPException(409, {
    message: "Review existing rules for this address in Outlook Settings → Mail → Rules, then try again.",
  });
  if (candidates.length > 1) throw conflict;
  const existing = candidates[0];
  if (existing) {
    // Never delete a renamed, repurposed or unrelated user rule on disconnect.
    const { redirectTo, ...otherActions } = existing.actions;
    if (existing.displayName !== name || redirectTo?.length !== 1 ||
        redirectTo[0].emailAddress.address.toLowerCase() !== binding.destination ||
        !isEmpty(otherActions) || !isEmpty(existing.conditions) || !isEmpty(existing.exceptions))
      throw conflict;
    if (binding.disconnect) {
      if (existing.isReadOnly || /^\.{1,2}$/.test(existing.id)) throw conflict;
      await request(rules + "/" + encodeURIComponent(existing.id), { method: "DELETE" });
    } else if (!existing.isEnabled || existing.hasError) throw conflict;
    return;
  }
  if (binding.disconnect) return;

  // Unconditional redirect preserves the original sender. Leave other rules running.
  const response = await request(rules, {
    method: "POST",
    body: JSON.stringify({
      displayName: name, sequence: 1, isEnabled: true,
      actions: { redirectTo: [{ emailAddress: { address: binding.destination } }], stopProcessingRules: false },
    }),
  });
  const created = rule.parse(await response.json());
  if (!created.isEnabled || created.hasError || created.actions.redirectTo?.length !== 1 ||
      created.actions.redirectTo[0].emailAddress.address.toLowerCase() !== binding.destination) throw conflict;
}

// The caller must atomically consume the unexpired state digest for this personal
// workspace first. No access or refresh tokens are ever returned to the caller.
export async function finishOutlook(
  config: OutlookConfig, binding: Binding, input: { state: string; code: string }, send: Send = fetch,
) {
  const redirect = callback(config, binding);
  if (!/^eachid-outlook-[\w-]{43}$/.test(input.state) || !input.code || input.code.length > 8192)
    throw new HTTPException(400, { message: "Invalid Outlook callback" });
  const signal = AbortSignal.timeout(20_000);
  try {
    const exchange = await send(oauth + "token", {
      method: "POST", signal, redirect: "error",
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirect,
        grant_type: "authorization_code", code: input.code, code_verifier: verifier(config, binding, input.state),
        scope,
      }),
    });
    if (!exchange.ok) throw new Error();
    const { access_token } = z.object({ access_token: z.string().min(1) }).parse(await exchange.json());
    const request: Send = async (url, init) => {
      const response = await send(url, {
        ...init, signal, redirect: "error",
        headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json" },
      });
      if (!response.ok) throw new Error();
      return response;
    };
    const profile = await request(graph + "?$select=mail", { method: "GET" });
    const { mail } = z.object({ mail: z.email().max(254) }).parse(await profile.json());
    const email = mail.toLowerCase();
    if (binding.disconnect && binding.disconnect.toLowerCase() !== email)
      throw new HTTPException(409, { message: "Select the Microsoft account connected to this address" });
    await syncRule(binding, request);
    return { email, connected: !binding.disconnect };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    // OAuth and Graph errors may contain private data. Never propagate the body or underlying exception.
    throw new HTTPException(502, { message: "Could not confirm forwarding. Check Outlook Settings → Mail → Rules before retrying." });
  }
}
