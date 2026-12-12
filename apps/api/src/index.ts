import { createClerkClient } from "@clerk/backend";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createApp } from "./app";
import { clerkMcpAuth } from "./mcp-auth";
import { importVaultKey } from "./crypto";
import { namesilo, whop } from "./domain-providers";
import * as schema from "./schema";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const origins = required("CLERK_AUTHORIZED_PARTIES")
  .split(",")
  .map((entry) => {
    const url = new URL(entry.trim());
    const local =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (!local && url.protocol !== "https:") ||
      url.origin !== entry.trim().replace(/\/$/, "")
    )
      throw new Error(
        "CLERK_AUTHORIZED_PARTIES must contain exact HTTPS origins or HTTP localhost origins",
      );
    return url.origin;
  });
const clerk = createClerkClient({
  secretKey: required("CLERK_SECRET_KEY"),
  publishableKey: required("CLERK_PUBLISHABLE_KEY"),
});
const db = drizzle(postgres(required("DATABASE_URL"), { max: 8 }), { schema });
const app = createApp({
  db,
  mcpAuth: clerkMcpAuth(clerk.idPOAuthAccessToken, required("CLERK_PUBLISHABLE_KEY"), process.env.MCP_RESOURCE_URL),
  origins,
  frontendOrigin: process.env.FRONTEND_ORIGIN?.replace(/\/$/, ""),
  kek: await importVaultKey(required("VAULT_KEK_BASE64")),
  ingestSecret: required("EMAIL_INGEST_SECRET"),
  shop: {
    registrar: process.env.NAMESILO_API_KEY ? namesilo(process.env.NAMESILO_API_KEY,fetch,process.env.NAMESILO_FORWARDING_MX) : undefined,
    billing: process.env.WHOP_API_KEY && process.env.WHOP_COMPANY_ID && process.env.WHOP_DOMAIN_PRODUCT_ID && process.env.WHOP_WEBHOOK_SECRET
      ? whop(process.env.WHOP_API_KEY, process.env.WHOP_COMPANY_ID, process.env.WHOP_DOMAIN_PRODUCT_ID, process.env.WHOP_WEBHOOK_SECRET) : undefined,
    enabled: process.env.DOMAIN_SHOP_CHECKOUT_ENABLED === "true" &&
      process.env.NAMESILO_ACCEPT_PRICE_DRIFT === "true" && process.env.NAMESILO_REJECT_INVALID_CONTACTS === "true",
  },
  entri: process.env.ENTRI_APPLICATION_ID && process.env.ENTRI_SECRET
    ? { applicationId: process.env.ENTRI_APPLICATION_ID, secret: process.env.ENTRI_SECRET }
    : undefined,
  authenticate: async (request) => {
    // Authenticate only the supplied bearer, never an ambient Clerk cookie.
    const bearerRequest = new Request(request.url, {
      headers: { Authorization: request.headers.get("Authorization") ?? "" },
    });
    const state = await clerk.authenticateRequest(bearerRequest, {
      acceptsToken: "session_token",
      authorizedParties: origins,
    });
    if (!state.isAuthenticated) return null;
    const auth = state.toAuth();
    return auth?.userId ? { userId: auth.userId, orgId: auth.orgId, orgRole: auth.orgRole } : null;
  },
});
export default {
  port: Number(process.env.PORT ?? 3100),
  hostname: "0.0.0.0",
  fetch: app.fetch,
};
