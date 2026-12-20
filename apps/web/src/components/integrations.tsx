import { useState } from "react";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BookOpen, Globe, Send } from "lucide-react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import { AgentPicker } from "./collections";
import { IntegrationPanel, RemoveIntegration } from "./integration-panel";
import { VaultKeys } from "./vault-keys";
import type { Identity } from "./workspace-overview";

const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
const path = "/v1/webhooks";
type Hook = {
  id: string;
  host: string;
  identityId: string | null;
  email: string | null;
  last: { delivered: boolean; nextAt: string | null; attempts: number } | null;
};

function delivery(last: Hook["last"]) {
  if (!last) return "Waiting for mail";
  if (last.delivered) return "Delivered";
  if (!last.nextAt) return "Delivery failed";
  return last.attempts ? "Retry scheduled" : "Queued";
}

function Webhooks() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [mailbox, setMailbox] = useState<Identity>();
  const [testing, setTesting] = useState("");
  const [result, setResult] = useState<{ hook: string; error?: string }>();
  const hooks = useQuery({
    queryKey: ["webhooks"],
    queryFn: () => workspaceRequest<Hook[]>(api, getToken, path),
    refetchInterval: 30000,
  });
  async function testHook(id: string) {
    if (testing) return;
    setTesting(id);
    setResult(undefined);
    try {
      const response = await workspaceRequest<{ delivered: boolean }>(
        api,
        getToken,
        path + "/" + id + "/test",
        "POST",
      );
      if (!response.delivered) throw new Error("Could not confirm delivery.");
      setResult({ hook: id });
    } catch (error) {
      setResult({
        hook: id,
        error: error instanceof Error ? error.message : "Could not confirm delivery.",
      });
    } finally {
      setTesting("");
      void client.invalidateQueries({ queryKey: ["history"] });
    }
  }
  return (
    <IntegrationPanel
      kind="webhooks"
      list={hooks}
      reset={() => setMailbox(undefined)}
      create={async (form) => {
        const result = await workspaceRequest<{ secret: string }>(api, getToken, path, "POST", {
          url: form.get("url"),
          identityId: mailbox?.id,
        });
        return result.secret;
      }}
      fields={
        <>
          <label>
            Endpoint URL
            <input
              type="url"
              required
              name="url"
              maxLength={2048}
              placeholder="https://example.com/eachid"
              autoComplete="off"
              pattern="https://.+"
              title="Use an HTTPS endpoint"
            />
          </label>
          <div className="hook-scope">
            Mailbox
            <AgentPicker
              api={api}
              getToken={getToken}
              current={mailbox}
              onChange={setMailbox}
              empty="All mailboxes"
              label="Webhook mailbox"
            />
            <small>
              {mailbox ? <bdi>{mailbox.email}</bdi> : "Includes current and future mailboxes."}
            </small>
          </div>
          <p className="hook-payload">
            <code>message.received</code> includes the mailbox and message IDs. The subject and body
            stay private.
          </p>
        </>
      }
    >
      {hooks.data?.map((h) => {
        const scope = h.identityId ? (h.email ?? "Mailbox unavailable") : "All mailboxes";
        return (
          <article key={h.id} className="integration-row">
            <div>
              <h3>
                <Globe size={16} aria-hidden />
                <bdi>{h.host}</bdi>
              </h3>
              <p>
                <bdi>{scope}</bdi>
              </p>
            </div>
            <div>
              <span
                className="integration-state"
                data-tone={
                  h.last?.delivered
                    ? "ok"
                    : !h.last
                      ? undefined
                      : h.last.nextAt
                        ? "warning"
                        : "error"
                }
              >
                {delivery(h.last)}
              </span>
              {h.last && (
                <p>
                  {h.last.attempts} {h.last.attempts === 1 ? "attempt" : "attempts"}
                </p>
              )}
            </div>
            <div className="integration-actions">
              <button
                className="secondary"
                disabled={!!testing}
                onClick={() => void testHook(h.id)}
              >
                <Send size={15} aria-hidden /> {testing === h.id ? "Sending…" : "Send test"}
              </button>
              <RemoveIntegration
                disabled={!!testing}
                name={h.host + " (" + scope + ")"}
                remove={() => workspaceRequest<void>(api, getToken, path + "/" + h.id, "DELETE")}
              />
            </div>
            {result?.hook === h.id && (
              <p role={result.error ? "alert" : "status"}>
                {result.error ?? "Test delivered. Your endpoint returned a 2xx response."}
              </p>
            )}
          </article>
        );
      })}
    </IntegrationPanel>
  );
}

export function Integrations() {
  return (
    <main className="ws-panel integrations">
      <header className="ws-page-heading">
        <h1>API &amp; Webhooks</h1>
        <a className="secondary" href="/docs/api" aria-label="API reference" title="API reference">
          <BookOpen size={16} aria-hidden /> <span>API reference</span>{" "}
          <ArrowUpRight size={14} aria-hidden />
        </a>
        <p>Manage Vault access and notifications for incoming email.</p>
      </header>
      <VaultKeys />
      <Webhooks />
    </main>
  );
}
