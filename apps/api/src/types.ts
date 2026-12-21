import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;
export type AppEnv = { Variables: { workspaceId: string; domainVerified?: boolean; activityIds?: string[] } };
