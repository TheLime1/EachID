import { ClerkProvider, SignInButton, useAuth } from "@clerk/react";
import { useEffect, useState, useRef } from "react";
import { productionApi, workspaceRequest, type Mailbox } from "@eachid/sdk";
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;

// Mount sign-in only on request. No visitor identity or run data feeds the public charts.
export function BenchmarkStart() {
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  if (!key) return <p role="alert">Sign-in is temporarily unavailable.</p>;
  return (
    <ClerkProvider publishableKey={key}>
      <Gate />
    </ClerkProvider>
  );
}

function Gate() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  if (!isLoaded) return <p role="status">Checking sign-in…</p>;
  if (!isSignedIn)
    return (
      <>
        <p>
          Sign in to choose one of your mailboxes for this private exercise.
        </p>
        <SignInButton mode="modal" forceRedirectUrl="/benchmark?manual=1#try">
          <button className="bm-btn primary">Sign in to EachID</button>
        </SignInButton>
      </>
    );
  return <MailboxChoice key={userId} />;
}

function MailboxChoice() {
  const { getToken } = useAuth();
  const [mailboxes, setMailboxes] = useState<Mailbox[]>();
  const [identityId, setIdentityId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef("");
  useEffect(() => {
    let active = true;
    workspaceRequest<Mailbox[]>(api, getToken, "/v1/identities")
      .then((rows) => {
        if (active) setMailboxes(rows);
      })
      .catch(() => {
        if (active) setError("Couldn’t load your mailboxes. Please try again.");
      });
    return () => {
      active = false;
    };
  }, [getToken]);
  async function start() {
    if (!identityId || busy) return;
    setBusy(true);
    setError("");
    key.current ||= crypto.randomUUID();
    try {
      const job = await workspaceRequest<{ id: string }>(
        api,
        getToken,
        "/v1/browser",
        "POST",
        {
          identityId,
          mode: "local",
          task: "benchmark",
          idempotencyKey: key.current,
        },
      );
      location.assign("/benchmark?id=" + encodeURIComponent(job.id));
    } catch {
      setError(
        "Couldn’t start the test. Choose an active mailbox and try again.",
      );
      setBusy(false);
    }
  }
  return (
    <div className="bm-chooser" data-ph-no-capture="">
      {mailboxes?.length ? (
        <>
          <label>
            Practice mailbox
            <select
              value={identityId}
              disabled={busy}
              onChange={(e) => {
                key.current = "";
                setIdentityId(e.target.value);
                setError("");
              }}
            >
              <option value="">Select a mailbox</option>
              {mailboxes.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.email}
                </option>
              ))}
            </select>
          </label>
          <p>
            Use a disposable password. You’ll get a verification code in this
            mailbox. This test runs locally and uses no credits.
          </p>
          <button
            className="bm-btn primary"
            disabled={busy || !identityId}
            onClick={() => void start()}
          >
            {busy ? "Starting…" : "Start private test"}
          </button>
        </>
      ) : mailboxes ? (
        <a className="bm-link" href="/workspace?view=Agents">
          Create a mailbox to get started
        </a>
      ) : (
        !error && <p role="status">Loading mailboxes…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
