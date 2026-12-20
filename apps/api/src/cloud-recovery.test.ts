import { expect, test } from "bun:test";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { pending, providers } from "./cloud-provider";
import { worker } from "./cloud-worker";
import * as schema from "./schema";

const url = process.env.TEST_DATABASE_URL;
test.skipIf(!url)(
  "recovery rotates past unresolved allocations and sessions without replaying jobs",
  async () => {
    const client = postgres(url!, { max: 1 });
    const db = drizzle(client, { schema });
    try {
      await migrate(db, {
        migrationsFolder: fileURLToPath(
          new URL("../migrations/", import.meta.url),
        ),
      });
      await db.transaction(async (tx) => {
        // Recovery is global. Shadow both tables on this connection so it
        // cannot pick up another suite's jobs. PostgreSQL cleans up on exit.
        await tx.execute(sql`create temporary table workspaces
          (like public.workspaces including defaults) on commit drop`);
        await tx.execute(sql`create temporary table browser_jobs
          (like public.browser_jobs including defaults) on commit drop`);
        const uuid = () => crypto.randomUUID();
        const owner = "user_" + uuid();
        const workspaceId = uuid();
        await tx
          .insert(schema.workspaces)
          .values({ id: workspaceId, clerkUserId: owner });
        const job = () => ({
          id: uuid(),
          workspaceId,
          requestKey: uuid(),
          identityId: uuid(),
          email: "test@example.invalid",
          target: "https://example.invalid/",
          task: "signup" as const,
          mode: "cloud" as const,
          phase: "signup" as const,
          status: "failed" as const,
          reason: "Interrupted worker",
          endedAt: new Date(Date.now() - 60000),
        });
        const legacy = [job(), job()];
        await tx.insert(schema.browserJobs).values(legacy.map((row, i) => ({
          ...row, task: i ? "signin" as const : "signup" as const,
          status: i ? "queued" as const : "pending" as const, reason: null, endedAt: null,
          meter: { version: "test", calls: [], sessions: [] },
        })));
        const missing = Array.from({ length: 21 }, () => ({
          ...job(),
          meter: { version: "test", calls: [], sessions: [], incomplete: true },
        }));
        const known = Array.from({ length: 11 }, () => ({
          ...job(),
          sessions: [uuid()],
          meter: { version: "test", calls: [], sessions: [pending("signup")] },
        }));
        await tx
          .insert(schema.browserJobs)
          .values([
            ...missing,
            ...known,
            { ...job(), phase: "verify", meter: missing[0].meter },
          ]);
        const config = {
          users: [owner],
          browserKey: "fake",
          openaiKey: "fake",
          proxyCountry: "us",
          concurrency: 1,
        };
        const lookups: string[] = [],
          stops: string[] = [],
          unexpected: string[] = [];
        const mock = providers(config, async (path, init) => {
          const url = new URL(path);
          if (url.search) {
            lookups.push(url.searchParams.getAll("metadata")[0].slice(4));
            return Response.json({ items: [] });
          }
          if (init.method === "PATCH")
            stops.push(url.pathname.split("/").at(-1)!);
          else if (init.method !== "GET") unexpected.push(path);
          return Response.json({ status: "active" });
        });
        const key = await crypto.subtle.generateKey(
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt"],
        );
        const w = worker(tx, key, config, mock);
        await w.recover();
        const retired = await tx.select().from(schema.browserJobs)
          .where(inArray(schema.browserJobs.id, legacy.map(row => row.id)));
        expect(retired).toHaveLength(2);
        for (const row of retired) {
          expect(row.status).toBe("cancelled");
          expect(row.endedAt).not.toBeNull();
          expect(row.grantHash).toBeNull();
        }
        expect(lookups).toHaveLength(20);
        expect(stops).toHaveLength(10);
        await w.recover();
        // Fill the rest of the second batch by wrapping to earlier retries.
        expect(lookups).toHaveLength(40);
        expect(stops).toHaveLength(20);
        expect(new Set(lookups)).toEqual(new Set(missing.map((j) => j.id)));
        expect(new Set(stops)).toEqual(
          new Set(known.map((j) => j.sessions[0])),
        );
        expect(unexpected).toEqual([]);
      });
    } finally {
      await client.end();
    }
  },
);
