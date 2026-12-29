import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { decryptValue, encryptValue } from "./crypto";
import { readJson } from "./request";
import { browserKeys } from "./schema";
import type { Database, AppEnv } from "./types";

export type CloudAccess = {
  enabled: boolean;
  kek: CryptoKey;
  verifyBrowserKey?: (key: string) => Promise<boolean>;
};

export const keyRequired = "Connect Browser Use in Workspace > Cloud key (/workspace?view=BrowserUse).";
export const cloudDisabled = "Cloud is disabled on this server.";

export async function browserKeyId(db: Database, workspaceId: string) {
  const [key] = await db.select({ id: browserKeys.id }).from(browserKeys)
    .where(eq(browserKeys.workspaceId, workspaceId));
  return key?.id ?? null;
}

export async function loadBrowserKey(db: Database, kek: CryptoKey, workspaceId: string, id: string) {
  const [key] = await db.select().from(browserKeys)
    .where(and(eq(browserKeys.workspaceId, workspaceId), eq(browserKeys.id, id)));
  return key && decryptValue(kek, key, "browser-use");
}

// Check browser access without starting a browser or retaining provider data.
export async function verifyBrowserKey(key: string, send: typeof fetch = fetch) {
  const response = await send("https://api.browser-use.com/api/v4/browsers", {
    headers: { "X-Browser-Use-API-Key": key },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403) return false;
  if (!response.ok) throw Error("Browser Use unavailable");
  return true;
}

export function browserKeyRoutes(db: Database, access: CloudAccess, serverUsers: Set<string>) {
  const api = new Hono<AppEnv & { Bindings: { session: { userId: string }; mcp?: boolean } }>();
  api.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (c.env.mcp) return c.json({ error: "Workspace session required" }, 403);
    await next();
  });
  const status = (user: string, configured: boolean) => ({
    enabled: access.enabled, configured, serverKey: access.enabled && serverUsers.has(user),
  });
  api.get("/", async (c) => c.json(status(c.env.session.userId,
    !!await browserKeyId(db, c.get("workspaceId")))));
  api.post("/", async (c) => {
    if (!access.enabled) return c.json({ error: cloudDisabled }, 503);
    const { apiKey } = await readJson(c.req.raw, z.strictObject({
      apiKey: z.string().trim().min(8).max(512).regex(/^[!-~]+$/),
    }));
    const verified = await (access.verifyBrowserKey ?? verifyBrowserKey)(apiKey).catch(() => null);
    if (verified === null) return c.json({ error: "Could not reach Browser Use. Try again later." }, 503);
    if (!verified) return c.json({ error: "Browser Use rejected the key. Check its browser permissions." }, 422);
    const workspaceId = c.get("workspaceId");
    const id = crypto.randomUUID();
    const envelope = await encryptValue(access.kek, workspaceId, id, apiKey, "browser-use");
    await db.insert(browserKeys).values({ workspaceId, id, ...envelope })
      .onConflictDoUpdate({ target: browserKeys.workspaceId, set: { id, ...envelope } });
    return c.json(status(c.env.session.userId, true));
  });
  api.delete("/", async (c) => {
    await db.delete(browserKeys).where(eq(browserKeys.workspaceId, c.get("workspaceId")));
    return c.json(status(c.env.session.userId, false));
  });
  return api;
}
