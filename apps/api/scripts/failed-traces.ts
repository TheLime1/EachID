// Run with the API service's existing operator environment. Only the same
// redacted projection as the owner dashboard is emitted, never raw job rows.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";
import { failedTraces } from "../src/failed-traces";
import * as schema from "../src/schema";

const { DATABASE_URL, CLOUD_OWNER_CLERK_USER_ID } = process.env;
const id = process.argv[2];
if (!DATABASE_URL || !CLOUD_OWNER_CLERK_USER_ID || (id && !z.uuid().safeParse(id).success))
  throw Error("Run bun apps/api/scripts/failed-traces.ts [task-uuid] in the API service environment.");
const client = postgres(DATABASE_URL, { max: 1 });
try {
  const result = await failedTraces(drizzle(client, { schema }), CLOUD_OWNER_CLERK_USER_ID, 1, id);
  console.log(JSON.stringify(result, null, 2));
} catch {
  console.error("Failed to read browser traces.");
  process.exitCode = 1;
} finally {
  await client.end();
}
