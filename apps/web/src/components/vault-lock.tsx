import { useAuth } from "@clerk/react";
import { useVerifiedAction, useFreshSignIn } from "./fresh-session";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  apiOrigin,
  generateVaultSecret,
  importVaultSecret,
  workspaceRequest,
  type UnlockedVault,
  type VaultConfig,
} from "@eachid/sdk";

const VaultContext = createContext<
  (UnlockedVault & { lock: () => void }) | null
>(null);
export function useVault() {
  const vault = useContext(VaultContext);
  if (!vault) throw new Error("Vault is locked.");
  return vault;
}

export function VaultLock({
  api,
  children,
}: {
  api: string;
  children: ReactNode;
}) {
  const { userId, sessionId } = useAuth();
  return (
    <LocalVault key={userId + "/" + sessionId} api={api}>
      {children}
    </LocalVault>
  );
}

function LocalVault({ api, children }: { api: string; children: ReactNode }) {
  const { getToken, userId } = useAuth();
  const freshSignIn = useFreshSignIn();
  const [vault, setVault] = useState<UnlockedVault>();
  const [draft, setDraft] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const config = useQuery({
    queryKey: ["vault-config", api, userId],
    queryFn: () =>
      workspaceRequest<VaultConfig>(api, getToken, "/v1/vault/config"),
    enabled: !!userId && !vault && !draft,
  });
  const setup = config.data?.keyId === null;
  function lock() {
    generation.current++;
    setVault(undefined);
    setDraft(undefined);
    setConfirming(false);
    setError("");
    setBusy(false);
  }
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function reset() {
      clearTimeout(timer);
      timer = setTimeout(lock, 5 * 60_000);
    }
    reset();
    window.addEventListener("pagehide", lock);
    document.addEventListener("pointerdown", reset);
    document.addEventListener("keydown", reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", lock);
      document.removeEventListener("pointerdown", reset);
      document.removeEventListener("keydown", reset);
    };
  }, [vault, draft]);

  // Only the public fingerprint enters the verification callback and request.
  const verify = useVerifiedAction(async (keyId: string) => {
    const token = await getToken({ skipCache: true });
    if (!token) throw new Error();
    const response = await fetch(apiOrigin(api) + "/v1/vault/unlock", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ keyId }),
    });
    if (!response.ok && response.status !== 403) throw new Error();
    return response.json();
  });
  async function unlock(secret: string) {
    if (busy || !config.data) return;
    const current = ++generation.current;
    setBusy(true);
    setError("");
    try {
      if (setup && (!draft || draft !== secret)) throw new Error();
      const local = await importVaultSecret(secret);
      if (!setup && local.keyId !== config.data.keyId) throw new Error();
      // Existing Vault keys are verified entirely on this device. Only the
      // one-time registration needs a recent server-verified session.
      const result = setup ? await verify(local.keyId) : config.data;
      if (
        result?.keyId !== local.keyId ||
        result.workspaceId !== config.data.workspaceId
      )
        throw new Error();
      if (current !== generation.current) return;
      setDraft(undefined);
      setConfirming(false);
      setVault({ ...local, workspaceId: result.workspaceId });
      if (setup) void config.refetch();
    } catch {
      if (current === generation.current)
        setError(
          "Check the saved Vault key and verify your identity. If setup already finished, reload the page.",
        );
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  if (vault)
    return (
      <VaultContext.Provider value={{ ...vault, lock }}>
        {children}
      </VaultContext.Provider>
    );
  return (
    <main className="ws-panel inventory" data-ph-no-capture>
      <header className="ws-page-heading">
        <h1>Vault</h1>
      </header>
      <section className="ws-card" style={{ maxWidth: 550, padding: 24 }}>
        <LockKeyhole size={22} aria-hidden />
        {config.isError ? (
          <p role="alert">
            Couldn’t load Vault.{" "}
            <button onClick={() => void config.refetch()}>Retry</button>
          </p>
        ) : !config.data ? (
          <p role="status">Loading Vault…</p>
        ) : (
          <>
            <h2>{setup ? "Protect your Vault" : "Unlock your Vault"}</h2>
            <p>
              Only devices with your Vault key can open saved logins. EachID
              can’t recover this key. Keep a backup in a trusted password
              manager.
            </p>
            {setup && !draft ? (
              <button
                className="primary"
                onClick={() => { if (freshSignIn()) setDraft(generateVaultSecret()); }}
              >
                Generate Vault key
              </button>
            ) : setup && !confirming ? (
              <div className="workspace-form">
                <label>
                  Save this key now
                  <input
                    readOnly
                    value={draft}
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                <button className="primary" onClick={() => setConfirming(true)}>
                  I saved my key
                </button>
              </div>
            ) : (
              <form
                className="workspace-form"
                autoComplete="off"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const secret = String(
                    new FormData(form).get("vaultKey") ?? "",
                  ).trim();
                  form.reset();
                  void unlock(secret);
                }}
              >
                <label>
                  {setup ? "Re-enter your saved key to confirm" : "Vault key"}
                  <input
                    type="password"
                    name="vaultKey"
                    required
                    autoComplete="off"
                    maxLength={64}
                    spellCheck={false}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  {busy
                    ? "Verifying…"
                    : setup
                      ? "Create encrypted Vault"
                      : "Unlock Vault"}
                </button>
                {setup && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Show key again
                  </button>
                )}
              </form>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
    </main>
  );
}
