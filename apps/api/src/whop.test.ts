import { expect, test } from "bun:test";
import { whopBilling } from "./whop";

test("Cloud renewals use only the linked buyer and plan, and paying users are deduplicated", async () => {
  const period = "2027-02-01T10:00:00.000Z";
  const row = {
    user_id: "user_first",
    status: "active",
    variant_id: "plan_FUHJ2XbWelrzk",
    current_period_end: period,
    cancel_at_period_end: false,
    manage_url: "https://whop.com/billing/manage/mber_test",
  };
  const service = whopBilling(
    "fixture",
    async () => null,
    async (url) => {
      const params = new URL(url).searchParams;
      expect(params.get("account_id")).toBe("biz_UdLFzGa6Wnoeyp");
      expect(params.getAll("statuses")).toEqual(["active", "canceling"]);
      const user = params.get("user_id");
      if (user)
        return Response.json({
          data: [
            row,
            {
              ...row,
              user_id: "user_second",
              cancel_at_period_end: true,
              manage_url: "https://example.com/billing/manage/untrusted",
            },
            { ...row, variant_id: "other" },
          ],
        });
      if (params.has("after"))
        return Response.json({
          data: [row, { ...row, user_id: "user_second" }],
        });
      return Response.json({
        data: [row, { ...row, user_id: "user_third", variant_id: "other" }],
        page_info: { has_next_page: true, end_cursor: "next" },
      });
    },
  );
  expect(await service.renewal("user_first")).toEqual({
    periodEnd: period,
    cardLast4: null,
    nextPaymentAt: period,
    cancelAtPeriodEnd: false,
    manageUrl: row.manage_url,
  });
  expect(await service.renewal("user_second")).toEqual({
    periodEnd: period,
    cardLast4: null,
    nextPaymentAt: null,
    cancelAtPeriodEnd: true,
    manageUrl: null,
  });
  expect(await service.renewal("user_other")).toBeNull();
  expect(await service.subscribers()).toEqual(
    new Set(["user_first", "user_second"]),
  );
});

test("billing displays only the last four digits of a matching payment", async () => {
  const buyer = "user_buyer",
    variant_id = "plan_FUHJ2XbWelrzk";
  let owner = buyer;
  const service = whopBilling(
    "fixture",
    async () => null,
    async (url) => {
      if (url.includes("/memberships?"))
        return Response.json({
          data: [
            {
              id: "mem_test",
              user_id: buyer,
              variant_id,
              status: "active",
              cancel_at_period_end: false,
            },
          ],
        });
      const params = new URL(url).searchParams;
      if (
        params.get("membership_id") !== "mem_test" ||
        params.get("order") !== "paid_at" ||
        params.get("direction") !== "desc" ||
        params.get("user_id") !== buyer ||
        params.get("status") !== "paid"
      )
        throw Error();
      return Response.json({
        data: [
          {
            account_id: "biz_UdLFzGa6Wnoeyp",
            user: { id: owner },
            membership_id: "mem_test",
            status: "paid",
            variant_id,
            payment_instrument: { card: { last4: "0123", exp_year: 2099 } },
          },
        ],
      });
    },
  );
  expect((await service.renewal(buyer))?.cardLast4).toBeNull();
  const details = await service.renewal(buyer, true);
  expect(details?.cardLast4).toBe("0123");
  expect(JSON.stringify(details)).not.toContain("2099");
  owner = "user_another";
  expect((await service.renewal(buyer, true))?.cardLast4).toBeNull();
});
