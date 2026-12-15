import { useHydrated } from "@tanstack/react-router";
import { ClerkProvider, useAuth } from "@clerk/react";
import { useEffect, useState, type FormEvent } from "react";
import { productionApi, workspaceRequest } from "@eachid/sdk";
import type { BrowserRun, Phase } from "@eachid/contracts/browser";
const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
type Grant = { email: string; grant: string; phase: Phase };

export function Exercise({ id }: { id: string }) {
  const hydrated = useHydrated();
  if (!hydrated) return <p>Opening exercise…</p>;
  if (!/^[\da-f-]{36}$/i.test(id))
    return <p>Open an exercise from your EachID agent.</p>;
  const saved = sessionStorage.getItem("exercise:" + id);
  if (saved) {
    try {
      const grant: Grant = JSON.parse(saved);
      if (
        grant?.grant &&
        grant.email &&
        ["signup", "signin"].includes(grant.phase)
      )
        return <Form id={id} initial={grant} cloud />;
    } catch {
      /* Do not reveal malformed local data */
    }
    return (
      <p role="alert">
        This exercise is unavailable. Request a new one from your agent.
      </p>
    );
  }
  if (!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY)
    return <p role="alert">Sign-in is temporarily unavailable.</p>;
  return (
    <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY!}>
      <Local id={id} />
    </ClerkProvider>
  );
}
function Local({ id }: { id: string }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [grant, setGrant] = useState<Grant & { identityId: string }>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!isSignedIn) return;
    let active = true;
    (async () => {
      const path = "/v1/browser/" + id;
      const job = await workspaceRequest<BrowserRun>(api, getToken, path);
      if (!active) return;
      if (job.mode !== "local")
        throw Error("This exercise needs a Cloud session.");
      const result = await workspaceRequest<Grant>(
        api,
        getToken,
        path + "/start",
        "POST",
        {
          identityId: job.identityId,
          task: job.task,
          target: job.target,
          approveVault: false,
        },
      );
      if (active) setGrant({ ...result, identityId: job.identityId });
    })().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [isSignedIn, id, getToken]);
  if (isLoaded && !isSignedIn)
    return <p>Sign into EachID in the browser that requested this exercise.</p>;
  if (error) return <p role="alert">{error}</p>;
  return grant ? (
    <Form initial={grant} id={id} idForInbox={grant.identityId} cloud={false} />
  ) : (
    <p>Opening exercise…</p>
  );
}
function Form({
  initial,
  id,
  cloud,
  idForInbox,
}: {
  idForInbox?: string;
  initial: Grant;
  id: string;
  cloud: boolean;
}) {
  const [phase, setPhase] = useState(initial.phase);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const label = {
    signup: "Create account",
    verify: "Verify email",
    logout: "Sign out",
    signin: "Sign in",
    complete: "Login complete",
  }[phase];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const response = await fetch(api + "/v1/exercise/" + id, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + initial.grant,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ phase, ...fields }),
        redirect: "error",
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || result.error) {
        setStopped(result.failed || response.status === 410);
        throw Error(result.error || "Try again");
      }
      if (phase === "logout") {
        sessionStorage.removeItem("exercise:" + id);
        if (!cloud) {
          location.replace("/benchmark?id=" + id);
          return;
        }
        setStopped(true);
      }
      if (result.phase === "complete")
        sessionStorage.removeItem("exercise:" + id);
      setPhase(result.phase);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection lost");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h2>{phase === "logout" ? "Email verified" : label}</h2>
      {phase === "complete" ? (
        <p>
          Private login test complete.{" "}
          {!cloud && (
            <a className="bm-link" href={"/workspace?view=Overview&task=" + id}>
              View phase timings
            </a>
          )}
        </p>
      ) : (
        <form key={phase} onSubmit={submit} autoComplete="off">
          {(phase === "signup" || phase === "signin") && (
            <>
              <p>
                Use {initial.email} and a disposable password just for this
                test.
              </p>
              <label>
                Email
                <input type="email" name="email" required autoComplete="off" />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  minLength={12}
                  maxLength={128}
                  required
                  placeholder="At least 12 characters"
                  autoComplete="new-password"
                />
              </label>
            </>
          )}
          {phase === "verify" && (
            <>
              <p>
                We sent a code to {initial.email}. Look for the subject ending
                in {id.slice(0, 8)}. It expires in five minutes.
              </p>
              <label>
                Verification code
                <input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
              {!cloud && idForInbox && (
                <a
                  className="bm-link"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={
                    "/workspace?view=Messages&inbox=" +
                    encodeURIComponent(idForInbox)
                  }
                >
                  Open inbox in a new tab
                </a>
              )}
            </>
          )}
          {phase === "logout" && (
            <p>Sign out of this practice account to test a fresh login.</p>
          )}
          {error && <p role="alert">{error}</p>}
          {!stopped && (
            <button className="bm-btn primary" disabled={busy}>
              {label}
            </button>
          )}
        </form>
      )}
    </>
  );
}
