import { startDomainMonitor } from "./domains";
import { siteBot } from "./web-bot-auth";
import { startDeliveryWorker } from "./webhooks";
import { startJobCleanup } from "./browser";
import { cloudConfig, worker } from "./cloud-worker";
import { whopBilling } from "./whop";
import { createClerkClient } from "@clerk/backend";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createApp } from "./app";
import { classifyLegacyMail } from "./mail-filter";
import { clerkMcpAuth } from "./mcp-auth";
import { importVaultKey } from "./crypto";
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
const kek = await importVaultKey(required("VAULT_KEK_BASE64"));
const credentialKey = required("CREDENTIAL_KEK_V1_BASE64");
if (credentialKey === required("VAULT_KEK_BASE64"))
  throw new Error("Vault and mail encryption require separate keys");
const credentialKek = await importVaultKey(credentialKey);
const cloud = cloudConfig(process.env);
const billing = cloud && process.env.WHOP_API_KEY
  ? whopBilling(process.env.WHOP_API_KEY, async (id) => {
      const email = (await clerk.users.getUser(id)).primaryEmailAddress;
      return email?.verification?.status === "verified" ? email.emailAddress : null;
    })
  : undefined;
const app = createApp({
  ownerId: process.env.CLOUD_OWNER_CLERK_USER_ID,
  userEmails: async (ids) => {
    const users=await clerk.users.getUserList({userId:ids,limit:ids.length});
    return new Map(users.data.map(user=>[user.id,user.primaryEmailAddress?.emailAddress??null]));
  },
  billing,
  cloudUsers: cloud?.users,
  db,
  githubUsername: async (userId) => {
    const user = await clerk.users.getUser(userId);
    const github = user.externalAccounts.find(
      (account) =>
        (account.provider === "oauth_github" ||
          account.provider === "github") &&
        account.verification?.status === "verified",
    );
    return github?.username ?? null;
  },
  mcpAuth: {
    ...clerkMcpAuth(
      clerk.idPOAuthAccessToken,
      required("CLERK_PUBLISHABLE_KEY"),
      process.env.MCP_RESOURCE_URL,
    ),
    telemetry: { secretKey: required("CLERK_SECRET_KEY") },
  },
  origins,
  frontendOrigin: process.env.FRONTEND_ORIGIN?.replace(/\/$/, ""),
  kek,
  credentialKek,
  ingestSecret: required("EMAIL_INGEST_SECRET"),
  dashboardSecret: process.env.DASHBOARD_SECRET,
  entri:
    process.env.ENTRI_APPLICATION_ID && process.env.ENTRI_SECRET
      ? {
          applicationId: process.env.ENTRI_APPLICATION_ID,
          secret: process.env.ENTRI_SECRET,
        }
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
    return auth?.userId
      ? {
          userId: auth.userId,
          domainVerified: auth.has({ reverification: { level: "multi_factor", afterMinutes: 1 } }),
          recentlyVerified: auth.has({ reverification: "strict" }),
        }
      : null;
  },
});
startJobCleanup(db);
void classifyLegacyMail(db, kek).catch(() => console.error("Could not finish classifying older messages"));
startDomainMonitor(db, siteBot(db,kek).resolveDns);
startDeliveryWorker(db,kek);
if (cloud) worker(db, kek, { ...cloud, billing, credentialKek }).start();
export default {
  port: Number(process.env.PORT ?? 3100),
  hostname: "0.0.0.0",
  idleTimeout: 90,
  fetch: app.fetch,
};
