import { useAuth, useReverification } from "@clerk/react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Dialog } from "radix-ui";

type Challenge = { cancel: () => void };
const FreshSession = createContext<(challenge: Challenge) => void>(({ cancel }) => cancel());

// GitHub is the only sign-in method on this instance. It is unavailable in
// Clerk's in-session factor picker. Never mark a pending request verified or
// replay it in a different session. The API checks the new sign-in itself.
export function useVerifiedAction<A extends unknown[], R>(action: (...args: A) => Promise<R>) {
  const prompt = useContext(FreshSession);
  return useReverification(action, { onNeedsReverification: prompt });
}

export function FreshSessionProvider({ children }: { children: ReactNode }) {
  const { signOut, sessionId } = useAuth();
  const [challenge, setChallenge] = useState<Challenge>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  function dismiss() {
    if (busy) return;
    challenge?.cancel();
    setChallenge(undefined);
    setError(false);
  }
  async function restart() {
    if (busy || !sessionId) return;
    setBusy(true);
    setError(false);
    const view = new URLSearchParams(window.location.search).get("view");
    const redirectUrl = "/workspace?view=" + (view === "API" || view === "Domains" ? view : "Vault");
    try {
      await signOut({ sessionId, redirectUrl });
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return <FreshSession.Provider value={next => {
    if (challenge) next.cancel();
    else setChallenge({ cancel: next.cancel });
  }}>
    {children}
    <Dialog.Root open={!!challenge} onOpenChange={open => { if (!open) dismiss(); }}>
      <Dialog.Overlay className="editor-backdrop" />
      <Dialog.Content className="editor-dialog" data-ph-no-capture>
        <div className="ws-card workspace-form">
          <Dialog.Title>Sign in again with GitHub</Dialog.Title>
          <Dialog.Description>
            This change needs a recent sign-in. Save your Vault key before leaving.
            You’ll return here to retry the action. Unsaved changes will be cleared.
          </Dialog.Description>
          {error && <p role="alert">Couldn’t sign out. Please try again.</p>}
          <button className="primary" disabled={busy} onClick={restart}>Sign out and continue</button>
          <button className="secondary" disabled={busy} onClick={dismiss}>Cancel</button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  </FreshSession.Provider>;
}

export function useFreshSignIn() {
  const { has } = useAuth();
  const prompt = useContext(FreshSession);
  return () => {
    if (has && !has({ reverification: "strict" })) {
      prompt({ cancel: () => {} });
      return false;
    }
    return true;
  };
}
