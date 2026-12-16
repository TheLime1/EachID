import { readJson } from "./request";
import { Hono } from "hono";
import { and, eq, gte, isNull, sql, asc, inArray } from "drizzle-orm";
import { z } from "zod";
import { mcpTools } from "@eachid/contracts/mcp";
import { messages, identities } from "./schema";
import type { Database, AppEnv } from "./types";

// Short-lived, per-process wakeups. Queries never hold a connection while
// sleeping. The periodic recheck covers mail accepted by another replica.
export function mailActions(
  db: Database,
  sender: ReturnType<typeof sql<string>>,
) {
  const listeners = new Map<string, Set<() => void>>();
  const api = new Hono<AppEnv>();
  const wake = (id: string) => {
    for (const notify of listeners.get(id) ?? []) notify();
  };
  const scope = (workspace: string, id?: string) =>
    and(
      eq(identities.workspaceId, workspace),
      id ? eq(identities.id, id) : undefined,
    );
  api.post("/read-all", async (c) => {
    const { inbox } = await readJson(
      c.req.raw,
      z.strictObject({ inbox: z.uuid().optional() }),
    );
    const owned = db
      .select({ id: identities.id })
      .from(identities)
      .where(scope(c.get("workspaceId"), inbox));
    if (inbox && !(await owned).length)
      return c.json({ error: "Identity not found" }, 404);
    if (inbox) c.set("activityIds", [inbox]);
    const result = await db
      .update(messages)
      .set({ readAt: sql`now()` })
      .where(and(isNull(messages.readAt), inArray(messages.identityId, owned)));
    return c.json({ updated: result.count });
  });
  api.post("/wait", async (c) => {
    const start = Date.now();
    const {
      inbox,
      sender: from,
      originalRecipient,
      timeoutSeconds,
      since,
    } = await readJson(c.req.raw, mcpTools.wait_for_email.schema);
    const after = since ? new Date(since) : new Date(start);
    if (+after < start - 3600000 || +after > start + 5000)
      return c.json({ error: "Use a start time within the last hour" }, 400);
    const workspace = c.get("workspaceId");
    const [owned] = await db
      .select({ id: identities.id, forward: identities.isForwarding })
      .from(identities)
      .where(scope(workspace, inbox));
    if (!owned) return c.json({ error: "Identity not found" }, 404);
    c.set("activityIds", [inbox]);
    const set = listeners.get(inbox) ?? new Set<() => void>();
    if (set.size >= 16 || listeners.size >= 2000)
      return c.json({ error: "Too many active waits" }, 429);
    listeners.set(inbox, set);
    const deadline = start + timeoutSeconds * 1000,
      signal = c.req.raw.signal;
    let notify: () => void = () => {};
    const resume = () => notify();
    set.add(resume);
    signal.addEventListener("abort", resume);
    try {
      while (!signal.aborted) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const ready = new Promise<void>((resolve) => {
          notify = resolve;
        });
        const candidates = await db
          .select({ id: messages.id, sender, receivedAt: messages.receivedAt })
          .from(messages)
          .innerJoin(identities, eq(identities.id, messages.identityId))
          .where(
            and(
              scope(workspace, inbox),
              gte(messages.ingestedAt, after),
              originalRecipient
                ? eq(
                    messages.originalRecipient,
                    originalRecipient.toLowerCase(),
                  )
                : undefined,
              from
                ? from.includes("@")
                  ? sql`lower(${sender})=${from}`
                  : sql`split_part(lower(${sender}),'@',2)=${from}`
                : undefined,
            ),
          )
          .orderBy(asc(messages.ingestedAt), asc(messages.id))
          .limit(2);
        const [message] = candidates;
        if (owned.forward && candidates.length > 1)
          return c.json({ timedOut: false, ambiguous: true, message: null });
        if (message) return c.json({ timedOut: false, message });
        const remaining = deadline - Date.now();
        if (remaining <= 0 || signal.aborted) break;
        timer = setTimeout(resume, Math.min(remaining, 3000));
        await ready;
        clearTimeout(timer);
      }
      return c.json({ timedOut: true, message: null });
    } finally {
      signal.removeEventListener("abort", resume);
      set.delete(resume);
      if (!set.size) listeners.delete(inbox);
    }
  });
  return { api, wake };
}
