import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import type { Driver } from "./cloud-drive";
import { providers } from "./cloud-provider";
import { signupCode } from "./cloud-signup-mail";
import { encryptValue, importVaultKey } from "./crypto";
import * as schema from "./schema";

const url = process.env.TEST_DATABASE_URL;
test.skipIf(!url)("Cloud signup mail stays bound to one live signup, origin, mailbox and fresh challenge", async () => {
  const pool = postgres(url!, { max: 4 });
  const db = drizzle(pool, { schema });
  const { browserJobs, identities, inventory, messages, workspaces } = schema;
  const uuid = () => crypto.randomUUID();
  const workspaceId = uuid(), identityId = uuid(), other = uuid();
  const email = "test." + identityId + "@eachid.email";
  const kek = await importVaultKey(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"));
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)) });
    await db.insert(workspaces).values({ id: workspaceId, clerkUserId: uuid() });
    await db.insert(identities).values([identityId, other].map(id => ({
      id, workspaceId, email: "test." + id + "@eachid.email", name: "Test", agent: "Test",
    })));
    const [job] = await db.insert(browserJobs).values({
      workspaceId, identityId, email, target: "https://example.co.uk/signup", lease: uuid(),
      task: "signup", mode: "cloud", status: "running", phase: "verify", requestKey: uuid(),
      startedAt: new Date(Date.now() - 120000),
      meter: { websiteTaskVersion: 1, version: "test", calls: [], sessions: [] },
    }).returning();
    const since = new Date(Date.now() - 2000);
    const unexpected = async (): Promise<never> => { throw new Error("Unexpected browser or provider access"); };
    const driver: Driver = {
      db, job, kek, check: async () => job, signal: new AbortController().signal,
      session: unexpected, saveMeter: unexpected,
      provider: providers({ users: [], browserKey: "", openaiKey: "", concurrency: 1, proxyCountry: "us" }, unexpected),
    };
    const read = (overrides: Partial<typeof job> = {}) => signupCode({ ...driver, job: { ...job, ...overrides } }, since);
    const deliver = async (subject: string, text = "Verify your email", patch: Partial<typeof messages.$inferInsert> = {}) => {
      const id = uuid();
      await db.insert(messages).values({
        id, identityId, deliveryId: uuid(), subject, truncated: false, sender: "team@untrusted.test",
        fromAddress: "team@updates.example.co.uk", receivedAt: new Date(),
        ...(await encryptValue(kek, workspaceId, id, text, "message")), ...patch,
      });
    };
    const clear = () => db.delete(messages).where(eq(messages.identityId, identityId));
    const label = "Your Example verification code: 0AB4C";
    await deliver(label, "Enter 0AB4C to verify");
    expect(await read()).toBeNull(); // Password form has not reserved an account.
    await db.insert(inventory).values({ workspaceId, identityId, serviceKey: "example.co.uk",
      service: "example.co.uk", status: "pending", method: "password" });
    for (const patch of [
      { mode: "local" }, { task: "signin" }, { task: "benchmark" }, { workspaceId: uuid() },
      { lease: uuid() }, { id: uuid() }, { identityId: other }, { email: "other@eachid.email" },
      { target: "https://co.uk/" }, { target: "https://user.github.io/" },
    ] as Partial<typeof job>[]) expect(await read(patch)).toBeNull();
    expect(await signupCode(driver, new Date(Date.now() - 90000))).toBeNull();
    await db.update(identities).set({ isForwarding: true }).where(eq(identities.id, identityId));
    expect(await read()).toBeNull();
    await db.update(identities).set({ isForwarding: false }).where(eq(identities.id, identityId));
    await db.update(browserJobs).set({ phase: "signup" }).where(eq(browserJobs.id, job.id));
    expect(await read()).toBeNull();
    await db.update(browserJobs).set({ phase: "verify" }).where(eq(browserJobs.id, job.id));
    for (const fromAddress of ["team@other.co.uk", "team@notexample.co.uk", "team@example.co.uk.evil.com"])
      await deliver("Verification code: 777777", undefined, { fromAddress });
    await deliver(label, undefined, { receivedAt: new Date(0) });
    await deliver(label, undefined, { ingestedAt: new Date(0) });
    await deliver(label, undefined, { identityId: other });
    const claims = await Promise.all([read(), read()]);
    expect(claims.filter(Boolean)).toEqual(["0AB4C"]);
    expect(await read()).toBeNull();
    await clear();
    await deliver("Confirm your email", JSON.stringify({ text: "Confirmation code: 001234" }),
      { rich: true, fromAddress: "signup@example.co.uk" });
    expect(await read()).toBe("001234");
    await clear();
    await deliver("Your Example verification code: ABCDE", "Use ABCDE to verify");
    expect(await read()).toBe("ABCDE");
    for (const patch of [{ isSpam: true }, { truncated: true }, { readAt: new Date() }]) {
      await clear();
      await deliver(label, undefined, patch);
      expect(await read()).toBeNull();
    }
    for (const text of ["To sign in", "Login request", "Reset your password", "Account recovery",
      "Payment approval", "Verification code: 001234", "Two-factor authentication"]) {
      await clear();
      await deliver(label, text);
      expect(await read()).toBeNull();
    }
    await clear();
    await deliver("Security code: 001234", "Use this code.");
    expect(await read()).toBeNull();
    await clear();
    await deliver(label);
    await deliver("Your Example verification code: 12345");
    expect(await read()).toBeNull();
    const [a, b] = await db.select().from(messages).where(eq(messages.identityId, identityId));
    expect([a.readAt, b.readAt]).toEqual([null, null]);
  } finally {
    await db.delete(browserJobs).where(eq(browserJobs.workspaceId, workspaceId));
    await db.delete(identities).where(eq(identities.workspaceId, workspaceId));
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await pool.end();
  }
}, 15000);
