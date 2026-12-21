// Run with Bun and DATABASE_URL. Preview with --prefix NAME --user-id CLERK_ID.
// To apply, repeat those arguments with --apply --workspace-id UUID --expected FINGERPRINT.
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";
import { redactMailboxJobs } from "../src/browser";
import * as schema from "../src/schema";
import type { Database } from "../src/types";

const {
  workspaces, inboxPrefixes, identities, messages, inventory, webhooks, browserJobs,
  forwardingSources, outlookStates, agentAllocations, inboxBatches, vaultEntries,
} = schema;
const target = z.strictObject({
  prefix: z.string().regex(/^[a-z0-9_-]{1,39}$/),
  "user-id": z.string().regex(/^user_[a-zA-Z0-9]+$/),
});
const options = z.union([
  target,
  target.extend({ apply: z.literal(true), "workspace-id": z.uuid(), expected: z.string().regex(/^[a-f0-9]{64}$/) }),
]);
class Refused extends Error {}

export async function resetPersonalWorkspace(db: Database, args: unknown) {
  const parsed = options.safeParse(args);
  if (!parsed.success) throw new Refused("Supply the exact prefix and Clerk user ID. Applying also requires the preview workspace ID and fingerprint.");
  const input = parsed.data;
  const apply = "apply" in input;
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    const owner = tx.select({ id: workspaces.id }).from(workspaces)
      .innerJoin(inboxPrefixes, eq(inboxPrefixes.workspaceId, workspaces.id))
      .where(and(eq(workspaces.clerkUserId, input["user-id"]), eq(inboxPrefixes.prefix, input.prefix)));
    const matches = await (apply ? owner.for("update") : owner);
    if (matches.length !== 1) throw new Refused("The prefix and user ID do not identify one workspace.");
    const workspaceId = matches[0].id;
    if (apply && input["workspace-id"] !== workspaceId) throw new Refused("Workspace mismatch.");

    // Lock the parent records before counting. Ingestion and provisioning acquire
    // shared locks on these rows, so a concurrent delivery cannot slip into the delete.
    const query = tx.select({ id: identities.id }).from(identities)
      .where(eq(identities.workspaceId, workspaceId)).orderBy(identities.id);
    const ids = (await (apply ? query.for("update") : query)).map(row => row.id);
    const mailboxHooks = and(eq(webhooks.workspaceId, workspaceId), isNotNull(webhooks.identityId));
    const mail = inArray(messages.identityId, ids);
    const tasks = and(eq(browserJobs.workspaceId, workspaceId), inArray(browserJobs.identityId, ids));
    const counts = async () => ({
      mailboxes: await tx.$count(identities, eq(identities.workspaceId, workspaceId)),
      messages: await tx.$count(messages, mail),
      accounts: await tx.$count(inventory, eq(inventory.workspaceId, workspaceId)),
      mailboxHooks: await tx.$count(webhooks, mailboxHooks),
      sources: await tx.$count(forwardingSources, eq(forwardingSources.workspaceId, workspaceId)),
      outlookStates: await tx.$count(outlookStates, eq(outlookStates.workspaceId, workspaceId)),
      allocations: await tx.$count(agentAllocations, eq(agentAllocations.workspaceId, workspaceId)),
      batches: await tx.$count(inboxBatches, eq(inboxBatches.workspaceId, workspaceId)),
      activeTasks: await tx.$count(browserJobs, and(tasks, inArray(browserJobs.status, ["pending", "queued", "running", "paused"]))),
      vaultEntries: await tx.$count(vaultEntries, eq(vaultEntries.workspaceId, workspaceId)),
    });
    const before = await counts();
    const expected = createHash("sha256").update(JSON.stringify([workspaceId, ids, before])).digest("hex");
    if (!apply) return { applied: false, workspaceId, before, expected };
    if (input.expected !== expected) throw new Refused("The preview changed. Run another dry run.");
    // Vault migration is separate. Never destroy a newly saved credential.
    if (before.vaultEntries) throw new Refused("Vault entries remain. Cleanup cancelled.");

    const jobs = await tx.selectDistinct({ id: browserJobs.identityId }).from(browserJobs).where(tasks);
    for (const { id } of jobs) await redactMailboxJobs(tx, { workspaceId, id });
    await tx.delete(webhooks).where(mailboxHooks);
    await tx.delete(forwardingSources).where(eq(forwardingSources.workspaceId, workspaceId));
    await tx.delete(outlookStates).where(eq(outlookStates.workspaceId, workspaceId));
    await tx.delete(agentAllocations).where(eq(agentAllocations.workspaceId, workspaceId));
    await tx.delete(inboxBatches).where(eq(inboxBatches.workspaceId, workspaceId));
    // Foreign keys remove inventory, messages and pending webhook deliveries.
    await tx.delete(identities).where(eq(identities.workspaceId, workspaceId));
    const after = await counts();
    if (Object.values(after).some(Boolean)) throw new Refused("Verification failed. Changes rolled back.");
    return { applied: true, workspaceId, before, after };
  }, apply ? undefined : { accessMode: "read only", isolationLevel: "repeatable read" });
}

async function main() {
  const { values } = parseArgs({
    options: {
      prefix: { type: "string" }, "user-id": { type: "string" }, apply: { type: "boolean" },
      "workspace-id": { type: "string" }, expected: { type: "string" },
    },
  });
  if (!process.env.DATABASE_URL) throw new Refused("DATABASE_URL is required.");
  const client = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    const result = await resetPersonalWorkspace(drizzle(client, { schema }), values);
    console.log(JSON.stringify(result));
  } finally {
    await client.end();
  }
}

if (import.meta.main) await main().catch(error => {
  console.error(error instanceof Refused ? error.message : "Reset unconfirmed. Check with a dry run before retrying.");
  process.exitCode = 1;
});
