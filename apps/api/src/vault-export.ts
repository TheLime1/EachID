import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { vaultEntries, workspaces } from "./schema";
import type { Database } from "./types";

type Entry = typeof vaultEntries.$inferSelect;
export const keyId = z.string().regex(/^[a-f0-9]{64}$/);
export const sealed = z.strictObject({
  version: z.literal(2),
  keyId,
  iv: z
    .string()
    .length(16)
    .regex(/^[a-zA-Z0-9+/]+$/),
  ciphertext: z
    .string()
    .min(24)
    .max(240000)
    .base64()
    .refine((value) => {
      const bytes = Buffer.from(value, "base64");
      return bytes.length > 16 && bytes.toString("base64") === value;
    }),
});

export function envelope(input: z.infer<typeof sealed>) {
  return {
    vaultKeyId: input.keyId,
    dataIv: input.iv,
    ciphertext: input.ciphertext,
  };
}

export async function config(db: Database, workspaceId: string) {
  const [result] = await db
    .select({ workspaceId: workspaces.id, keyId: workspaces.vaultKeyId })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return result;
}

export async function requireKey(
  db: Database,
  workspaceId: string,
  expected: string,
) {
  if ((await config(db, workspaceId))?.keyId !== expected)
    throw new HTTPException(409, {
      message: "Unlock this workspace’s Vault first.",
    });
}

function binding({ id, label, identityId, revision }: Entry) {
  return { id, label, identityId, revision };
}
export function encryptedEntry(row: Entry) {
  return {
    ...binding(row),
    sealed: {
      version: 2,
      keyId: row.vaultKeyId,
      iv: row.dataIv,
      ciphertext: row.ciphertext,
    },
  };
}

// Single statement snapshot. Plaintext formatting happens only after the client
// has authenticated every ciphertext, including standalone secrets.
export async function exportVault(db: Database, workspaceId: string) {
  const rows = await db
    .select()
    .from(vaultEntries)
    .where(eq(vaultEntries.workspaceId, workspaceId))
    .orderBy(vaultEntries.createdAt, vaultEntries.id);
  return rows.map(encryptedEntry);
}
