import { ArrowUpRight, Globe2, Search } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { shopTlds } from "@eachid/contracts";
import { productionApi } from "@eachid/sdk";
import { type Results, usd } from "./domain-prices";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const extensions = shopTlds.map((tld) => "." + tld).join(", ");

export function DomainPreview() {
  const [input, setInput] = useState("");
  const [data, setData] = useState<Results>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const query = input.trim().toLowerCase();
  const [label, suffix, ...extra] = query.split(".");
  const invalid = !!query && (
    !/^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ||
    !!extra.length || (suffix !== undefined && !shopTlds.some((tld) => tld === suffix))
  );

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !query || invalid) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setData(undefined);
    setError("");
    try {
      const url = new URL("/v1/domain-shop/search", api);
      url.searchParams.set("q", query);
      const response = await fetch(url, {
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]),
      });
      if (!response.ok) {
        if (response.status !== 429) throw new Error();
        if (!controller.signal.aborted) setError("Too many searches. Please try again in a minute.");
        return;
      }
      const result: Results = await response.json();
      if (!Array.isArray(result.results)) throw new Error();
      if (!controller.signal.aborted) setData(result);
    } catch {
      if (!controller.signal.aborted)
        setError("We couldn’t check prices right now. Please try again.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section className="domain-preview" id="domains" aria-labelledby="domain-title">
      <div>
        <h2 id="domain-title">Your domain, one inbox per agent.</h2>
        <p>
          Connect your domain and forward only the addresses your agents need.
          When you buy a domain through EachID, we verify it and set up
          forwarding automatically for each new inbox.
        </p>
        <a href="/blog/custom-email-domain-for-ai-agents">
          How to connect your domain <ArrowUpRight size={16} />
        </a>
      </div>
      <div className="address-demo">
        <form onSubmit={search}>
          <label htmlFor="preview-domain">Find a new domain</label>
          <div className="preview-input">
            <Globe2 size={18} />
            <input
              id="preview-domain"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={input}
              maxLength={67}
              onChange={(event) => {
                active.current?.abort();
                active.current = null;
                setInput(event.target.value);
                setBusy(false);
                setData(undefined);
                setError("");
              }}
              aria-invalid={invalid}
              aria-describedby="preview-help"
              placeholder="yourteam"
            />
            <button type="submit" disabled={busy || invalid || !query}>
              <Search size={16} /> {busy ? "Checking…" : "Check"}
            </button>
          </div>
          <p id="preview-help">
            {invalid ? "Enter a name or a domain ending in " + extensions + "." : extensions}
          </p>
        </form>
        <div aria-live="polite">
          {error && <p role="alert">{error}</p>}
          {!busy && !error && !data && (
            <p>Check availability and prices without signing in. A search never reserves a domain.</p>
          )}
          {data && (data.results.length === 0 ? (
            <p>No matching offers with confirmed prices. Try another name or extension.</p>
          ) : (
            <>
              <p>Available through EachID · USD</p>
              <ul>
                {data.results.map((row) => (
                  <li key={row.domain}>
                    <strong>{row.domain}</strong>
                    <div>
                      <span>{usd(row.retailCents)} first year</span>
                      <small>Est. renewal {usd(row.renewalCents)}/yr</small>
                    </div>
                    {data.checkoutAvailable && (
                      <a href={"/workspace?view=Domains&buy=" + encodeURIComponent(row.domain)}
                        aria-label={"Register " + row.domain}>Register <ArrowUpRight size={14} /></a>
                    )}
                  </li>
                ))}
              </ul>
              {!data.checkoutAvailable && <p>Prices are live. Registration is currently closed.</p>}
            </>
          ))}
        </div>
      </div>
    </section>
  );
}
