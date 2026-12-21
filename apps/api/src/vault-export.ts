import { eq } from "drizzle-orm";
import { z } from "zod";
import { decryptValue, encryptValue } from "./crypto";
import { vaultEntries } from "./schema";
import type { Database } from "./types";

type Entry = typeof vaultEntries.$inferSelect;
type Binding = Pick<
  Entry,
  "id" | "workspaceId" | "identityId" | "label" | "revision"
>;
export const password = z.string().min(1).max(8192);
export const username = z.string().trim().min(1).max(254);
const login = z.strictObject({ username, password });
const standalone = z.strictObject({ value: z.string() });

// Authenticate the login's identity and revision as well as its workspace
// and record ID, so moving an envelope or replaying an old revision fails.
function context({ identityId, label, revision }: Binding) {
  return `credential:${JSON.stringify([identityId, label, revision])}` as const;
}

export function protectCredential(
  key: CryptoKey,
  row: Binding,
  credential: z.infer<typeof login> | z.infer<typeof standalone>,
) {
  return encryptValue(
    key,
    row.workspaceId,
    row.id,
    JSON.stringify(credential),
    context(row),
  );
}

export async function revealCredential(key: CryptoKey, row: Entry) {
  const { id, label, identityId, revision } = row;
  const text = await decryptValue(key, row, context(row));
  const credential = (identityId ? login : standalone).safeParse(
    JSON.parse(text),
  );
  if (!credential.success) throw new Error("Invalid stored credential");
  return { id, label, identityId, revision, ...credential.data };
}

export async function exportVault(
  db: Database,
  workspaceId: string,
  key: CryptoKey,
) {
  const rows = await db
    .select()
    .from(vaultEntries)
    .where(eq(vaultEntries.workspaceId, workspaceId))
    .orderBy(vaultEntries.createdAt, vaultEntries.id);
  return Promise.all(rows.map((row) => revealCredential(key, row)));
}
