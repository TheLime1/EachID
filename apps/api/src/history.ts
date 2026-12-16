import { Hono, type Context } from "hono";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { activities, identities } from "./schema";
import type { AppEnv, Database } from "./types";

// Only server-defined operation names. Never persist arguments, searches, response data or URLs.
const actions: Record<string, string> = {
  "POST forwarding/test": "test_forwarding",
  "POST forwarding/sources": "connect_forwarding",
  "DELETE forwarding/sources": "disconnect_forwarding",
  "POST forwarding/outlook/finish": "update_outlook_forwarding",
  "POST agents": "create_agent",
  "POST identities": "create_agent",
  "PATCH identities/:id": "update_agent",
  "POST inboxes/provision": "provision_inboxes",
  "POST messages/read-all":"mark_all_as_read",
  "POST messages/wait":"wait_for_email",
  "GET messages/:id": "read_message",
  "DELETE messages/:id": "delete_message",
  "GET vault/:id": "reveal_login",
  "POST vault": "save_account",
  "POST inventory": "record_account",
  "PATCH inventory/:id": "update_account_status",
  "DELETE inventory/:id": "remove_inventory_entry",
  "DELETE vault/:id": "remove_login",
  "POST vault/reveal": "reveal_logins",
  "POST vault/export": "export_vault",
  "PATCH vault/:id/password": "update_password",
  "POST password-changes/:id/review": "review_password_change",
  "POST domains": "prepare_domain",
  "POST domains/:id/verify": "verify_domain",
  "DELETE domains/:id": "remove_domain",
  "POST vault-keys": "create_vault_key",
  "DELETE vault-keys/:id": "revoke_vault_key",
  "POST webhooks": "create_webhook",
  "DELETE webhooks/:id": "remove_webhook",
  "POST browser/:id/start": "approve_browser_task",
  "POST browser/:id/cancel": "cancel_browser_task",
};
export async function recordActivity<E extends AppEnv>(
  db: Database,
  c: Context<E>,
  clientId?: string,
  tool?: string,
) {
  const path = c.req.path.slice(4).replace(/[a-f0-9-]{36}/gi, ":id");
  const action = tool ?? actions[c.req.method + " " + path];
  if (
    !action ||
    action === "get_browser_task" ||
    action === "get_password_change"
  )
    return;
  const inbox = z.uuid().safeParse(c.req.query("inbox"));
  const ids =
    (c.get("activityIds") as string[] | undefined) ??
    (path === "messages" && inbox.success ? [inbox.data] : []);
  await db.insert(activities).values(
    (ids.length ? ids : [null]).map((identityId) => ({
      action,
      clientId,
      identityId,
      workspaceId: c.get("workspaceId"),
      success: c.res.ok,
    })),
  );
}

export function historyRoutes(db: Database) {
  return new Hono<AppEnv>().get("/", async (c) => {
    if (!c.get("isAdmin"))
      return c.json({ error: "Administrator required" }, 403);
    const parsed = z
      .object({
        page: z.coerce.number().int().min(1).max(1000000).default(1),
        size: z.coerce.number().int().min(1).max(100).default(25),
        q: z.string().trim().max(254).default(""),
        inbox: z.uuid().optional(),
      })
      .safeParse(c.req.query());
    if (!parsed.success)
      return c.json({ error: "Invalid history filters" }, 400);
    const { page, size, q, inbox } = parsed.data;
    const join = and(
      eq(identities.id, activities.identityId),
      eq(identities.workspaceId, activities.workspaceId),
    );
    const where = and(
      eq(activities.workspaceId, c.get("workspaceId")),
      inbox ? eq(activities.identityId, inbox) : undefined,
      q
        ? or(
            ...[
              activities.action,
              activities.clientId,
              identities.name,
              identities.email,
            ].map((col) => sql`strpos(lower(${col}), lower(${q})) > 0`),
          )
        : undefined,
    );
    const [items, [count]] = await Promise.all([
      db
        .select({
          id: activities.id,
          action: activities.action,
          success: activities.success,
          clientId: activities.clientId,
          createdAt: activities.createdAt,
          email: identities.email,
          identityId: identities.id,
        })
        .from(activities)
        .leftJoin(identities, join)
        .where(where)
        .orderBy(desc(activities.createdAt), desc(activities.id))
        .limit(size)
        .offset((page - 1) * size),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(activities)
        .leftJoin(identities, join)
        .where(where),
    ]);
    return c.json({ items, total: count.total });
  });
}
