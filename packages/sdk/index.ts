export * from "./vault.js";
import { identitySchema } from "@eachid/contracts";
export {EachID, verifyWebhook, type InventoryEntry, type VaultLogin, type VaultReveal, type Mailbox, type Page} from "./client.js";

export class EachIDError extends Error {
  constructor(message:string,readonly status:number,readonly reverificationRequired:boolean) { super(message); this.name="EachIDError"; }
}

export const productionApi = "https://api.eachid.dev";
export type TokenProvider = () => Promise<string | null>;

export function apiOrigin(baseUrl: string) {
  const url = new URL(baseUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  ) {
    throw new Error(
      "EachID requires an HTTPS API origin or HTTP on localhost.",
    );
  }
  return url.origin;
}

export async function workspaceRequest<T>(
  baseUrl: string,
  getToken: TokenProvider,
  path: string,
  method = "GET",
  data?: unknown,
  query?: URLSearchParams,
  idempotencyKey?: string,
): Promise<T> {
  if (!/^\/v1\/[a-z0-9/-]+$/i.test(path))
    throw new Error("Invalid workspace API path.");
  const origin = apiOrigin(baseUrl);
  const token = await getToken();
  if (!token) throw new Error("Sign in to your EachID account.");
  if (token.trim().startsWith("eid_local_")) throw new Error("A local Vault key cannot be used as an API token.");
  const url = new URL(path, origin);
  if (query) url.search = query.toString();
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null) as {error?:unknown;clerk_error?:{reason?:string}} | null;
    throw new EachIDError(
      details &&
      typeof details === "object" &&
      "error" in details &&
      typeof details.error === "string"
        ? details.error
        : "Workspace request failed (HTTP " + response.status + ").",
      response.status, details?.clerk_error?.reason==="reverification-error",
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function listIdentities(baseUrl: string, token: string) {
  const result = await workspaceRequest(
    baseUrl,
    async () => token,
    "/v1/identities",
  );
  return identitySchema
    .array()
    .parse(result)
    .map((identity) => ({
      ...identity,
      inboxUrl:
        "https://eachid.dev/workspace?" +
        new URLSearchParams({ view: "Messages", inbox: identity.id }),
    }));
}
