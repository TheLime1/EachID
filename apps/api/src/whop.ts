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
type Whop = ReturnType<typeof whopBilling>;
export type Billing = Pick<Whop, "match" | "active" | "checkout"> &
  Partial<Pick<Whop, "renewal" | "subscribers">>;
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
  async function memberships(userId?: string) {
    const rows = [];
    let after = "";
    for (let page = 0; page < 100; page++) {
      const params = new URLSearchParams({
        account_id: "biz_UdLFzGa6Wnoeyp",
        first: "100",
      });
      if (userId) params.set("user_id", userId);
      if (after) params.set("after", after);
      params.append("statuses", "active");
      params.append("statuses", "canceling");
      const res = await send(
        "https://api.whop.com/api/v1/memberships?" + params,
        {
          headers: { Authorization: "Bearer " + key },
          redirect: "error",
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!res.ok) throw Error("Membership details unavailable");
      const body = z
        .object({
          data: z.array(
            z.object({
              id: z.string().optional(),
              user_id: z.string().nullable(),
              variant_id: z.string().nullable(),
              status: z.string(),
              current_period_end: z.iso.datetime({ offset: true }).nullish(),
              cancel_at_period_end: z.boolean().nullish(),
              manage_url: z.string().nullish(),
              product_id: z.string().nullish(),
            }),
          ),
          page_info: z
            .object({
              has_next_page: z.boolean(),
              end_cursor: z.string().nullish(),
            })
            .optional(),
        })
        .parse(await res.json());
      rows.push(
        ...body.data.filter(
          (row) =>
            row.status === "active" &&
            row.variant_id === plan &&
            row.user_id &&
            (!row.product_id || row.product_id === "prod_zFr6c4F5nFLS1") &&
            (!userId || row.user_id === userId),
        ),
      );
      if (!body.page_info?.has_next_page) return rows;
      if (!body.page_info.end_cursor || after === body.page_info.end_cursor)
        break;
      after = body.page_info.end_cursor;
    }
    throw Error("Incomplete membership list");
  }
  // A membership doesn't identify the card for the next charge. Show only
  // the last successful payment and discard all other payment details.
  async function lastCard(membership: string, buyer: string) {
    const params = new URLSearchParams({
      account_id: "biz_UdLFzGa6Wnoeyp",
      variant_id: plan,
      membership_id: membership,
      user_id: buyer,
      status: "paid",
      order: "paid_at",
      direction: "desc",
      first: "1",
    });
    const res = await send("https://api.whop.com/api/v1/payments?" + params, {
      headers: { Authorization: "Bearer " + key },
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const row = (await res.json()).data?.[0];
    if (
      row?.membership_id !== membership ||
      row.account_id !== "biz_UdLFzGa6Wnoeyp" ||
      row.user?.id !== buyer ||
      row.variant_id !== plan ||
      row.status !== "paid"
    )
      return null;
    const digits = z
      .string()
      .regex(/^\d{4}$/)
      .safeParse(row.payment_instrument?.card?.last4);
    return digits.success ? digits.data : null;
  }
  return {
    async renewal(id: string, includeCard = false) {
      const rows = await memberships(id);
      if (rows.length !== 1) return null;
      const r = rows[0];
      return {
        cardLast4:
          includeCard && r.id
            ? await lastCard(r.id, id).catch(() => null)
            : null,
        periodEnd: r.current_period_end ?? null,
        nextPaymentAt:
          r.cancel_at_period_end === false
            ? (r.current_period_end ?? null)
            : null,
        cancelAtPeriodEnd: r.cancel_at_period_end ?? null,
        manageUrl: r.manage_url?.startsWith("https://whop.com/billing/")
          ? r.manage_url
          : null,
      };
    },
    async subscribers() {
      return new Set((await memberships()).map((r) => r.user_id!));
    },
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

export async function linkedUser(
  db: Pick<Database, "select">,
  workspaceId: string,
) {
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
