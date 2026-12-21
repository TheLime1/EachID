import { readJson as read, idParam as uuid } from "./request";
import { passwordReplacement } from "@eachid/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { clearSecrets } from "./browser";
import { browserJobs, vaultEntries } from "./schema";
import type { AppEnv, Database } from "./types";
import { password, protectCredential, revealCredential } from "./vault-export";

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
  nextPassword: string,
  credentialKek: CryptoKey,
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
  if (entry.revision !== revision) throw conflict();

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
  const previous = await revealCredential(credentialKek, entry);
  if (!("username" in previous)) throw conflict();
  const envelope = await protectCredential(
    credentialKek,
    { ...entry, revision: revision + 1 },
    { username: previous.username, password: nextPassword },
  );
  await tx
    .update(vaultEntries)
    .set({ ...envelope, revision: revision + 1 })
    .where(owned);
  return { id, identityId: entry.identityId, revision: revision + 1 };
}

export function passwordRoutes(db: Database, credentialKek: CryptoKey) {
  const api = new Hono<Env>();
  api.patch("/vault/:id/password", async (c) => {
    if (c.env.mcp || !c.env.session)
      return c.json({ error: "Signed-in user required" }, 403);
    c.header("Cache-Control", "private, no-store");
    const data = await read(
      c.req.raw,
      passwordReplacement.extend({ password }),
    );
    const result = await db.transaction((tx) =>
      replace(
        tx,
        c.get("workspaceId"),
        uuid(c.req.param("id")),
        data.revision,
        data.password,
        credentialKek,
      ),
    );
    c.set("activityIds", [result.identityId]);
    return c.json(result);
  });

  return api;
}
