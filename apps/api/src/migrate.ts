import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const client = postgres(url, { max: 1 });
try {
  // A single connection keeps the advisory lock across the migrator's transactions.
  await client`select pg_advisory_lock(124550, 1)`;
  await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)) });
  console.log("EachID database migrations applied");
} finally {
  await client.end();
}
