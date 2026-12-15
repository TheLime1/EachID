const pending = "eachid.outlook.state";
const statePattern = /^eachid-outlook-[\w-]{43}$/;
type OutlookReturn = { state: string; code: string } | { error: string };

// Run before the router and monitoring initialize. Only the expected state is
// stored in the tab. Never persist a code or pass one through route search.
function capture(): OutlookReturn | undefined {
  if (typeof window === "undefined" || location.pathname !== "/workspace") return;
  const fragment = new URLSearchParams(location.hash.slice(1));
  const state = fragment.get("state");
  if (!state?.startsWith("eachid-outlook-")) return;
  history.replaceState(history.state, "", "/workspace?view=Agents&forwarding=setup");
  try {
    if (statePattern.test(state) && sessionStorage.getItem(pending) === state) {
      sessionStorage.removeItem(pending);
      const code = fragment.get("code");
      if (code && !fragment.has("error")) return { state, code };
      return { error: "Microsoft authorization was canceled or failed. Try again." };
    }
  } catch {
    // Storage may have been disabled while the user was away.
  }
  return { error: "This tab has no matching Microsoft request. Start again." };
}

let result = capture();
export function takeOutlookReturn() {
  const current = result;
  result = undefined;
  return current;
}

export function openOutlook(url: string) {
  const link = new URL(url);
  const state = link.searchParams.get("state");
  if (
    link.origin !== "https://login.microsoftonline.com" ||
    link.pathname !== "/consumers/oauth2/v2.0/authorize" ||
    link.username ||
    link.password ||
    link.hash ||
    link.searchParams.get("redirect_uri") !== location.origin + "/workspace" ||
    link.searchParams.get("response_mode") !== "fragment" ||
    !state ||
    !statePattern.test(state)
  )
    throw new Error("Invalid Microsoft authorization link.");
  try {
    sessionStorage.setItem(pending, state);
  } catch {
    throw new Error("Enable session storage for EachID to connect Microsoft securely.");
  }
  location.assign(link.href);
}
