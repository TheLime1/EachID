import { useAuth, useUser } from "@clerk/react";
import { useState } from "react";
import { useVerifiedAction } from "./fresh-session";

export function ConnectLocal({ request }: { request: string }) {
  const { getToken } = useAuth();
  const { user } = useUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const match = /^(\d{4,5})\.([\w-]{43})\.([\w-]{43})$/.exec(request);
  const port = Number(match?.[1]);
  const approve = useVerifiedAction(async (challenge: string) => {
    const bearer = await getToken({ skipCache: true });
    if (!bearer) throw Error();
    const response = await fetch("/workspace/keys", {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      body: JSON.stringify({ challenge }),
    });
    if (!response.ok && response.status !== 403) throw Error();
    return response.json();
  });
  if (!match || port < 1024 || port > 65535)
    return <p role="alert">Invalid connection request. Restart EachID Vault Setup.</p>;
  const [, , state, challenge] = match;
  async function connect() {
    setBusy(true);
    setError(false);
    try {
      const grant = await approve(challenge);
      if (typeof grant?.code !== "string" || !/^[\w-]{43}$/.test(grant.code)) throw Error();
      window.location.replace("http://127.0.0.1:" + port + "/callback?" +
        new URLSearchParams({ code: grant.code, state }));
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return (
    <section className="ws-card workspace-form" data-ph-no-capture style={{ maxWidth: 460, textAlign: "left" }}>
      <h1>Connect local Codex</h1>
      <p>Signed in as {user?.username || user?.primaryEmailAddress?.emailAddress || "your EachID account"}</p>
      <p>Codex on this PC can read any saved login, one at a time, for 90 days. Passwords can appear in AI history.</p>
      <p>Only approve if you opened EachID Vault Setup on this PC. Revoke access anytime in API &amp; Webhooks.</p>
      {error && <p role="alert">Couldn’t connect. Retry or restart EachID Vault Setup.</p>}
      <button type="button" className="primary" disabled={busy} onClick={connect}>
        {busy ? "Connecting…" : "Connect to EachID"}
      </button>
      <a className="secondary" href="/workspace?view=API">Cancel</a>
    </section>
  );
}
