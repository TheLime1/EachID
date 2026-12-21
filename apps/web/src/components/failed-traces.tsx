import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { workspaceRequest, productionApi } from "@eachid/sdk";
import { ChevronRight, Copy, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type Failure = {
  id: string;
  owner: boolean;
  task: string;
  phase: string;
  mode: string;
  source: string | null;
  target: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  reason: string | null;
  calls: unknown[];
  sessions: unknown[];
  trace: null | {
    model?: string;
    instructions?: string;
    omitted?: number;
    events: {
      at: string; phase: string; event: string; step?: number; action?: string;
      result?: string; controls?: string[]; status?: number;
    }[];
  };
};
const utc = (date: string) => new Date(date).toISOString().replace("T", " ").replace("Z", " UTC");
function FailureRow({ item }: { item: Failure }) {
  const { trace, target, task, reason, mode, startedAt, endedAt } = item;
  const exportText = () => JSON.stringify(item, null, 2);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportText());
      toast.success("Trace copied");
    } catch { toast.error("Couldn’t copy. Download the JSON instead."); }
  };
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([exportText()], { type: "application/json" }));
    link.download = "eachid-failure-" + item.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return <details className="failure-row">
    <summary>
      <ChevronRight size={16} />
      <div>
        <h3>{target ? new URL(target).hostname : "Removed destination"} · {task}</h3>
        <p>{reason || "Task failed"}</p>
        <code>{utc(endedAt ?? item.createdAt)} · {item.id.slice(0, 8)}</code>
      </div>
      <span>{mode} / {item.owner ? "Owner" : "User"}</span>
    </summary>
    <div className="failure-body">
      <div className="ws-heading-actions">
        <button className="secondary" onClick={copy}><Copy size={14}/> Copy for Codex</button>
        <button className="secondary" onClick={download}><Download size={14}/> Download JSON</button>
      </div>
      <p>Task <code>{item.id}</code><br/>
        Requested {utc(item.createdAt)}{startedAt && <> · Started {utc(startedAt)}</>}<br/>
        {item.source ?? "Request"} · {mode} · {task} · {target ?? "Removed destination"}<br/>
        Failed during {item.phase} · {item.calls.length} model calls · {item.sessions.length} browser sessions
      </p>
      {trace ? <>
        {trace.instructions && <details>
          <summary>Browser model instructions · {trace.model}</summary>
          <pre>{trace.instructions}</pre>
        </details>}
        <ol>
          {trace.events.map(({ at, event, phase, step, action, controls, result, status }, i) =>
            <li key={i}>
              <code title={utc(at)}>{at.slice(11,23)}</code>
              <div><strong>{event}</strong> · {phase}{step !== undefined && " #" + (step + 1)}
                {[action, result, status, controls?.join(", ")].filter(Boolean).map((v, n) =>
                  <code key={n}> · {v}</code>)}</div>
            </li>)}
        </ol>
        {trace.omitted && <p>{trace.omitted} intermediate events omitted.</p>}
      </> : <p>Only the task summary was recorded for this run.</p>}
      <details><summary>Full diagnostic JSON</summary><pre>{exportText()}</pre></details>
    </div>
  </details>;
}

export function FailedTraces() {
  const { getToken, userId } = useAuth();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["failed-traces", userId, page], gcTime: 0, retry: false,
    queryFn: () => workspaceRequest<{ items: Failure[]; more: boolean }>(
      import.meta.env.VITE_EACHID_API_URL || productionApi, getToken, "/v1/admin/failed-traces",
      "GET", undefined, new URLSearchParams({ page: String(page) }),
    ),
  });
  const data = query.isError ? undefined : query.data;
  return <main className="ws-panel history" data-ph-no-capture>
    <header className="ws-page-heading"><h1>Failed traces</h1></header>
    <section className="ws-card">
      <div className="ws-card-heading">
        <h2>Failed browser tasks</h2>
        <button className="secondary" disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={14}/> Refresh
        </button>
      </div>
      <p>All workspaces, including yours. Times are UTC. Traces show EachID requests and browser actions.
        Original chats and field values are excluded.</p>
      {query.isPending ? <p role="status">Loading traces…</p> :
        !data ? <p role="alert">Couldn’t load failed traces.</p> :
        !data.items.length ? <p>No failures on this page.</p> :
        data.items.map(item => <FailureRow key={item.id} item={item}/>)}
      {(page > 1 || data?.more) && <div className="ws-heading-actions">
        <button className="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        Page {page}
        <button className="secondary" disabled={!data?.more} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </section>
  </main>;
}
