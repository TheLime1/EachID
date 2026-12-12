import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { shopTlds } from "@eachid/contracts";
import { type Offer, type Results, usd } from "./domain-prices";

type Session = { api: string; getToken: TokenProvider };
type Order = {
  id: string;
  domain: string;
  status: string;
  retailCents: number;
  checkoutUrl: string | null;
};
const message = (err: unknown) =>
  err instanceof Error ? err.message : "The request failed. Try again.";
const statusText: Record<string, string> = {
  preparing: "Preparing your registration",
  creating_checkout: "Preparing your checkout",
  awaiting_payment: "Awaiting payment",
  paid: "Payment received",
  registering: "Registering with NameSilo",
  registered: "Registration complete",
  review_required: "EachID is reviewing your order",
  refund_required: "Your order requires a refund",
  refunded: "Refund issued",
};
function checkoutLink(raw: string | null) {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    return u.origin === "https://whop.com" && !u.username && !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}
export function OrderStatus({
  api,
  getToken,
  orderId,
}: Session & { orderId: string }) {
  const order = useQuery({
    queryKey: ["domain-order", orderId],
    queryFn: () =>
      workspaceRequest<Order>(
        api,
        getToken,
        "/v1/domain-shop/orders/" + orderId,
      ),
    refetchInterval: (q) =>
      [
        "preparing",
        "creating_checkout",
        "awaiting_payment",
        "paid",
        "registering",
      ].includes(q.state.data?.status ?? "")
        ? 8000
        : false,
  });
  const client = useQueryClient();
  useEffect(() => {
    if (order.data?.status === "registered") void client.invalidateQueries({ queryKey: ["domains"] });
  }, [order.data?.status, client]);
  const reconcile = useMutation({
    mutationFn: () =>
      workspaceRequest<Order>(
        api,
        getToken,
        "/v1/domain-shop/orders/" + orderId + "/reconcile",
        "POST",
        {},
      ),
    onSuccess: () => order.refetch(),
  });
  if (order.error) return <p role="alert">{message(order.error)}</p>;
  if (!order.data) return <p role="status">Checking your order…</p>;
  const { domain, status, retailCents, checkoutUrl } = order.data;
  const url = checkoutLink(checkoutUrl);
  return (
    <article className="domain-order">
      <h2>{domain}</h2>
      <p role="status">
        {statusText[status] ?? status} · {usd(retailCents)}
      </p>
      {status === "awaiting_payment" && url && (
        <a className="secondary" href={url}>
          Resume Whop checkout
        </a>
      )}
      {[
        "awaiting_payment",
        "paid",
        "preparing",
        "registering",
        "review_required",
        "refund_required",
      ].includes(status) && (
        <button
          className="secondary"
          disabled={reconcile.isPending}
          onClick={() => reconcile.mutate()}
        >
          Check with payment provider
        </button>
      )}
      {reconcile.error && <p role="alert">{message(reconcile.error)}</p>}
    </article>
  );
}
const fields = [
  ["firstName", "First name", "given-name", 32],
  ["lastName", "Last name", "family-name", 32],
  ["address", "Street address", "street-address", 128],
  ["city", "City", "address-level2", 64],
  ["region", "State or region", "address-level1", 64],
  ["postalCode", "Postal code", "postal-code", 16],
  ["country", "Country (two-letter code)", "country", 2],
  ["email", "Contact email", "email", 128],
  ["phone", "Phone (+1.2025550123)", "tel", 20],
] as const;
function Registration({
  api,
  getToken,
  offer,
  cancel,
}: Session & { offer: Offer; cancel: () => void }) {
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const registrant = Object.fromEntries(new FormData(event.currentTarget));
    registrant.country = String(registrant.country).trim().toUpperCase();
    const body = {
      domain: offer.domain,
      expectedRetailCents: offer.retailCents,
      acceptTerms: true,
      registrant,
    };
    const payload = JSON.stringify(body);
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, key: crypto.randomUUID() };
    try {
      const order = await workspaceRequest<Order>(
        api,
        getToken,
        "/v1/domain-shop/checkout",
        "POST",
        body,
        undefined,
        attempt.current.key,
      );
      const statusUrl =
        "/workspace?" +
        new URLSearchParams({ view: "Domains", order: order.id });
      const url = checkoutLink(order.checkoutUrl);
      window.history.replaceState(null, "", statusUrl);
      window.location.assign(
        order.status === "awaiting_payment" && url ? url : statusUrl,
      );
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <section className="registration">
      <h3>Register {offer.domain}</h3>
      <p>
        {usd(offer.retailCents)} for one year. Auto-renewal is off. EachID sends
        these contact details to NameSilo to register you as the domain holder.
        Whop processes your payment.
      </p>
      <form onSubmit={submit} className="workspace-form registration-fields">
        {fields.map(([name, label, autoComplete, maxLength]) => (
          <label key={name}>
            {label}
            <input
              required
              name={name}
              autoComplete={autoComplete}
              maxLength={maxLength}
              type={
                name === "email" ? "email" : name === "phone" ? "tel" : "text"
              }
              pattern={
                name === "country"
                  ? "[a-zA-Z]{2}"
                  : name === "phone"
                    ? "\\+[1-9][0-9]{0,2}[.][0-9]{4,14}"
                    : undefined
              }
            />
          </label>
        ))}
        <label className="custom-domain-option terms">
          <input type="checkbox" required />
          <span>
            I accept the{" "}
            <a
              href="https://www.namesilo.com/support/v2/articles/general-terms/terms-and-conditions"
              target="_blank"
              rel="noreferrer"
            >
              NameSilo registration agreement
            </a>{" "}
            for this domain.
          </span>
        </label>
        <div className="domain-actions">
          <button className="primary" disabled={busy}>
            Continue to Whop · {usd(offer.retailCents)}
          </button>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={cancel}
          >
            Cancel
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export function DomainStore({ api, getToken, initial = "" }: Session & { initial?: string }) {
  const [query, setQuery] = useState(initial);
  const [offer, setOffer] = useState<Offer | null>(null);
  const orders = useQuery({
    queryKey: ["domain-orders"],
    queryFn: () =>
      workspaceRequest<Order[]>(api, getToken, "/v1/domain-shop/orders"),
  });
  const offers = useQuery({
    queryKey: ["domain-shop", query],
    enabled: !!query,
    staleTime: 0,
    queryFn: () =>
      workspaceRequest<Results>(
        api,
        getToken,
        "/v1/domain-shop/search",
        "GET",
        undefined,
        new URLSearchParams({ q: query }),
      ),
  });
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get("q") ?? "")
      .trim()
      .toLowerCase();
    setOffer(null);
    if (q && q === query) void offers.refetch();
    else setQuery(q);
  }
  return (
    <section>
      <p>When you buy a domain through EachID, we verify it and configure forwarding automatically for each new inbox.</p>
      <form onSubmit={search} className="workspace-form">
        <label>
          Domain search
          <input
            name="q"
            defaultValue={initial}
            placeholder="coolagent"
            aria-describedby="domain-extensions"
            required
            maxLength={253}
          />
        </label>
        <button className="primary" disabled={offers.isFetching}>
          Search domains
        </button>
      </form>
      <p id="domain-extensions">
        Search {shopTlds.map((t) => "." + t).join(", ")}
      </p>
      {offers.isFetching && (
        <p role="status">Checking availability…</p>
      )}
      {offers.error && <p role="alert">{message(offers.error)}</p>}
      {offers.data && !offers.isFetching && !offers.error && (
        <>
          {!offers.data.results.length && (
            <p role="status">
              No matching names with confirmed registration and renewal prices.
              Try another name.
            </p>
          )}
          {!!offers.data.results.length && !offers.data.checkoutAvailable && (
            <p role="status">
              You can check prices now. Checkout is currently unavailable.
            </p>
          )}
          <div className="records">
            {offers.data.results.map((row) => (
              <article key={row.domain}>
                <h3>{row.domain}</h3>
                <p>
                  {usd(row.retailCents)} for the first year
                  {Number.isInteger(row.renewalCents) && (
                    <>
                      {" "}
                      &middot; Estimated renewal {usd(row.renewalCents)}/year
                    </>
                  )}
                </p>
                {offers.data.checkoutAvailable && (
                  <button className="secondary" onClick={() => setOffer(row)}>
                    Register {row.domain}
                  </button>
                )}
                {offers.data.checkoutAvailable &&
                  offer?.domain === row.domain && (
                    <Registration
                      key={row.domain}
                      api={api}
                      getToken={getToken}
                      offer={row}
                      cancel={() => setOffer(null)}
                    />
                  )}
              </article>
            ))}
          </div>
        </>
      )}
      {!!orders.data?.length && (
        <section>
          <h2>Your domain orders</h2>
          <div className="records">
            {orders.data.map((o) => (
              <article key={o.id}>
                <a
                  href={
                    "/workspace?" +
                    new URLSearchParams({ view: "Domains", order: o.id })
                  }
                >
                  {o.domain} · {usd(o.retailCents)} ·{" "}
                  {statusText[o.status] ?? o.status} ↗
                </a>
              </article>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
