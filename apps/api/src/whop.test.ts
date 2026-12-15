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
    nextPaymentAt: period,
    cancelAtPeriodEnd: false,
    manageUrl: row.manage_url,
  });
  expect(await service.renewal("user_second")).toEqual({
    nextPaymentAt: null,
    cancelAtPeriodEnd: true,
    manageUrl: null,
  });
  expect(await service.renewal("user_other")).toBeNull();
  expect(await service.subscribers()).toEqual(
    new Set(["user_first", "user_second"]),
  );
});
