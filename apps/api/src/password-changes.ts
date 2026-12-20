import { readJson as read, idParam as uuid } from "./request";
import { reverificationError } from "@clerk/backend/internal";
import { passwordReplacement } from "@eachid/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { clearSecrets } from "./browser";
import { browserJobs, vaultEntries } from "./schema";
import type { AppEnv, Database } from "./types";
import { envelope, sealed } from "./vault-export";
import type { z } from "zod";

type Env = AppEnv & {
  Bindings: {
    session: { recentlyVerified?: boolean };
    mcp?: boolean;
  };
};
const conflict = () =>
  new HTTPException(409, {
    message: "Refresh the Vault entry and try again",
  });

// Queued sign-ins were approved for a different password.
async function replace(
  tx: Database,
  workspaceId: string,
  id: string,
  revision: number,
  input: z.infer<typeof sealed>,
) {
  const owned = and(
    eq(vaultEntries.workspaceId, workspaceId),
    eq(vaultEntries.id, id),
  );
  const [entry] = await tx
    .select()
    .from(vaultEntries)
    .where(owned)
    .for("update");
  if (!entry?.identityId)
    throw new HTTPException(404, { message: "No matching Vault login" });
  if (entry.revision !== revision || entry.vaultKeyId !== input.keyId)
    throw conflict();

  const jobs = and(
    eq(browserJobs.workspaceId, workspaceId),
    eq(browserJobs.vaultId, id),
    eq(browserJobs.task, "signin"),
  );
  const active = await tx
    .select({ status: browserJobs.status })
    .from(browserJobs)
    .where(
      and(jobs, inArray(browserJobs.status, ["queued", "running", "paused"])),
    )
    .for("update");
  if (active.some((job) => job.status !== "queued"))
    throw new HTTPException(409, {
      message:
        "A sign-in is running. Wait for it to finish or cancel it first.",
    });
  if (active.length) {
    await tx
      .update(browserJobs)
      .set({
        ...clearSecrets,
        status: "cancelled",
        reason: "Vault password changed",
        endedAt: new Date(),
      })
      .where(and(jobs, eq(browserJobs.status, "queued")));
  }
  await tx
    .update(vaultEntries)
    .set({ ...envelope(input), revision: revision + 1 })
    .where(owned);
  return { id, identityId: entry.identityId, revision: revision + 1 };
}

export function passwordRoutes(db: Database) {
  const api = new Hono<Env>();
  api.patch("/vault/:id/password", async (c) => {
    if (c.env.mcp || !c.get("isAdmin"))
      return c.json({ error: "Workspace administrator session required" }, 403);
    if (!c.env.session.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const data = await read(c.req.raw, passwordReplacement.extend({ sealed }));
    const result = await db.transaction((tx) =>
      replace(
        tx,
        c.get("workspaceId"),
        uuid(c.req.param("id")),
        data.revision,
        data.sealed,
      ),
    );
    c.set("activityIds", [result.identityId]);
    return c.json(result);
  });

  return api;
}
