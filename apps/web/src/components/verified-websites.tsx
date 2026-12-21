import { useEffect, useState } from "react";
import { Tabs } from "radix-ui";
import { ArrowUp, BadgeCheck, ChevronLeft, ChevronRight, CircleCheck, Globe2, Search, X } from "lucide-react";
import { apiOrigin, EachIDError, productionApi, workspaceRequest, type TokenProvider } from "@eachid/sdk";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
type Verified = { domain: string; verifiedBy: "admin" | "community" };
type WebsiteVote = { domain: string; votes: number; voted: boolean };
type Results = { items: (Verified | WebsiteVote)[]; page: number; size: number; total: number };
type Props = { dashboard: false } | { dashboard: true; getToken: TokenProvider };
const normalize = (value: string) => value.trim().toLowerCase().replace(/^www\./, "");

export function VerifiedWebsites(props: Props) {
  return (
    <section className="websites-board" aria-label="Website directory" data-ph-no-capture>
      {props.dashboard ? (
        <Tabs.Root defaultValue="verified">
          <Tabs.List aria-label="Website lists">
            <Tabs.Trigger value="verified">Verified websites</Tabs.Trigger>
            <Tabs.Trigger value="requests">Website requests</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="verified"><WebsiteList /></Tabs.Content>
          <Tabs.Content value="requests"><WebsiteList getToken={props.getToken} /></Tabs.Content>
        </Tabs.Root>
      ) : <WebsiteList />}
    </section>
  );
}

function SiteIcon({ domain, verified }: { domain: string; verified: boolean }) {
  const [failed, setFailed] = useState(false);
  // Only the public directory can request a favicon. Never send search text,
  // private requests or a visitor's referrer to an icon service.
  return (
    <span className="websites-icon" aria-hidden="true">
      {verified && !failed && domainPattern.test(domain) ? (
        <img src={"https://icons.duckduckgo.com/ip3/" + encodeURIComponent(domain) + ".ico"}
          width={18} height={18} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={() => setFailed(true)} />
      ) : domain.charAt(0).toUpperCase()}
    </span>
  );
}

async function directory(query: URLSearchParams, signal: AbortSignal): Promise<Results> {
  const url = new URL("/v1/verified-websites", apiOrigin(api));
  url.search = query.toString();
  const response = await fetch(url, { signal, credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error("Directory unavailable");
  return response.json();
}

function WebsiteList({ getToken }: { getToken?: TokenProvider }) {
  const [input, setInput] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [results, setResults] = useState<Results | null>(null);
  const [failed, setFailed] = useState(false);
  const [voting, setVoting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const query = normalize(input);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ q: query, page: String(page), size: "10" });
    setFailed(false);
    // Avoid forwarding accidental email addresses or full URLs as search queries.
    if (!/^[a-z0-9.-]*$/.test(query)) {
      setResults({ items: [], page: 1, size: 10, total: 0 });
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const data = getToken
          ? await workspaceRequest<Results>(api, getToken, "/v1/website-votes", "GET", undefined, params)
          : await directory(params, signal);
        if (signal.aborted) return;
        if (!data.items.length && page > 1) setPage(1);
        else setResults(data);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }, query ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [getToken, query, page, reload]);

  function search(value: string) {
    setInput(value);
    setPage(1);
    setNotice("");
    setError("");
  }

  async function vote(domain: string) {
    if (!getToken || voting) return;
    setNotice("");
    setError("");
    if (!domainPattern.test(domain) || domain.startsWith("www.") || domain.length > 253) {
      setError("Enter a domain like example.com without a URL, path or email address.");
      return;
    }
    const prior = results?.items.find(item => item.domain === domain);
    if (prior && "voted" in prior && prior.voted) {
      setNotice("You already upvoted " + domain + ".");
      return;
    }
    setVoting(true);
    try {
      const saved = await workspaceRequest<WebsiteVote>(api, getToken, "/v1/website-votes", "POST", { domain });
      setNotice("Upvoted " + saved.domain + ".");
      setResults(current => current && ({
        ...current,
        items: current.items.map(item => item.domain === saved.domain ? saved : item),
      }));
      setReload(value => value + 1);
    } catch (e) {
      const status = e instanceof EachIDError ? e.status : 0;
      if (status === 409) {
        setNotice(domain + " is already verified.");
        setReload(value => value + 1);
      } else if (status === 400) setError("Enter a public domain like example.com or example.co.uk.");
      else if (status === 429) setError("You've reached the voting limit. Try again later.");
      else setError("Couldn't save your vote. Try again.");
    } finally {
      setVoting(false);
    }
  }

  const pages = results ? Math.ceil(results.total / results.size) : 0;
  const name = getToken ? "website requests" : "verified websites";
  return (
    <div className="websites-list">
      {getToken && <p className="websites-help">Request a domain or upvote an existing request. One vote per website.</p>}
      <form onSubmit={event => { event.preventDefault(); if (getToken) void vote(query); }}>
        <div className="websites-input">
          {getToken ? <Globe2 size={17} /> : <Search size={17} />}
          <input
            type={getToken ? "text" : "search"}
            aria-label={getToken ? "Website domain" : "Search verified websites"}
            placeholder={getToken ? "example.com" : "Search by domain"}
            value={input} onChange={event => search(event.target.value)}
            spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={253}
            disabled={voting} aria-invalid={!!error}
          />
          {input && <button type="button" disabled={voting} aria-label="Clear domain" onClick={() => search("")}><X size={15}/></button>}
        </div>
        {getToken && <button className="websites-submit" type="submit" disabled={!query || voting}>
          <ArrowUp size={16}/> Upvote
        </button>}
      </form>
      {error && <p className="websites-message" role="alert">{error}</p>}
      {notice && <p className="websites-message" role="status">{notice}</p>}
      {failed ? (
        <p role="alert" className="websites-state">Couldn’t load {name}.
          <button type="button" onClick={() => setReload(value => value + 1)}>Retry</button>
        </p>
      ) : !results ? (
        <p role="status" className="websites-state">Loading {name}…</p>
      ) : !results.total ? (
        <p role="status" className="websites-state">
          {query ? (getToken ? "No matching requests." : "No matching websites.")
            : (getToken ? "No requests yet. Enter a domain to start." : "No verified websites yet.")}
        </p>
      ) : (
        <>
          <ul aria-label={getToken ? "Website requests by votes" : "Verified websites"} key={results.page}>
            {results.items.map(item => (
              <li key={item.domain}>
                <SiteIcon domain={item.domain} verified={"verifiedBy" in item}/>
                <span className="websites-domain">{item.domain}</span>
                {"verifiedBy" in item ? (
                  item.verifiedBy === "admin" ?
                    <span className="websites-check admin"><BadgeCheck size={18}/> Verified by admin</span> :
                    <span className="websites-check"><CircleCheck size={17}/> Verified by community</span>
                ) : (
                  <button type="button" className="websites-count" disabled={voting || item.voted}
                    aria-label={(item.voted ? "Upvoted " : "Upvote ") + item.domain}
                    aria-pressed={item.voted} onClick={() => vote(item.domain)}>
                    <ArrowUp size={16} />{item.votes.toLocaleString()}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {pages > 1 && <nav aria-label="Website pagination">
            <span>{(page - 1) * results.size + 1}–{Math.min(page * results.size, results.total)} of {results.total}</span>
            <button type="button" disabled={page === 1 || voting || page !== results.page} aria-label="Previous page" onClick={() => setPage(page - 1)}><ChevronLeft size={16}/></button>
            <button type="button" disabled={page === pages || voting || page !== results.page} aria-label="Next page" onClick={() => setPage(page + 1)}><ChevronRight size={16}/></button>
          </nav>}
        </>
      )}
    </div>
  );
}
