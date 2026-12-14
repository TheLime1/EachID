import { eq, and, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { workspaces } from "./schema";
import type { Database } from "./types";

// The account's domain-registration product must never confer browser access.
const plan = "plan_FUHJ2XbWelrzk";
const members = z.object({
  data: z.array(
    z.object({
      user: z
        .object({
          id: z.string().startsWith("user_"),
          email: z.string().nullish(),
        })
        .nullable(),
    }),
  ),
});
export type Billing = ReturnType<typeof whopBilling>;
export function whopBilling(
  key: string,
  verifiedEmail: (id: string) => Promise<string | null>,
  send: (url: string, options: RequestInit) => Promise<Response> = fetch,
) {
  async function lookup(filter: { query: string } | { user_ids: string }) {
    const params = new URLSearchParams({
      account_id: "biz_UdLFzGa6Wnoeyp",
      product_ids: "prod_zFr6c4F5nFLS1",
      variant_ids: plan,
      membership_status: "active",
      first: "2",
      ...filter,
    });
    try {
      const response = await send(
        "https://api.whop.com/api/v1/members?" + params,
        {
          headers: { Authorization: "Bearer " + key },
          redirect: "error",
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!response.ok) throw Error();
      const { data } = members.parse(await response.json());
      if (!data.length) return null;
      if (data.length !== 1 || !data[0].user) throw Error();
      return data[0].user;
    } catch {
      // Never forward provider URLs, user records, credentials or raw errors.
      throw new HTTPException(503, {
        message: "Could not verify Cloud access. Try again.",
      });
    }
  }
  return {
    async active(id: string) {
      return (await lookup({ user_ids: id }))?.id === id;
    },
    async match(userId: string) {
      const email = (await verifiedEmail(userId))?.trim().toLowerCase();
      if (!email)
        throw new HTTPException(403, {
          message: "Verify your primary EachID email first.",
        });
      const user = await lookup({ query: email });
      if (!user) return null;
      if (user.email?.trim().toLowerCase() !== email)
        throw new HTTPException(409, {
          message: "Whop could not confirm the email on this subscription.",
        });
      return user.id;
    },
    checkout: "https://whop.com/checkout/" + plan + "/",
  };
}

export async function linkedUser(db: Pick<Database, "select">, workspaceId: string) {
  const [row] = await db
    .select({ id: workspaces.whopUserId })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return row?.id;
}

export async function linkSubscription(
  db: Database,
  workspaceId: string,
  whopId: string,
) {
  // An email reassignment must not let two workspaces share one subscription.
  try {
    const [row] = await db
      .update(workspaces)
      .set({ whopUserId: whopId })
      .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.whopUserId)))
      .returning({ id: workspaces.id });
    return !!row;
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === "23505")
      throw new HTTPException(409, {
        message: "This subscription is already linked.",
      });
    throw error;
  }
}
