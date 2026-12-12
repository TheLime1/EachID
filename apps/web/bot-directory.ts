export const directoryPath = "/.well-known/http-message-signatures-directory";
const directoryType = "application/http-message-signatures-directory+json";

export async function botDirectory(
  request: Request,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  if (new URL(request.url).origin !== "https://eachid.dev")
    return new Response(null, { status: 404 });
  // Forward only the signed bytes and their proof. No caller headers or
  // query parameters leave the Worker, even if the origin is unavailable.
  const upstream = await send("https://api.eachid.dev/web-bot-auth/directory", {
    method: "GET",
    // This workerd version supports manual redirects. Reject every non-200 below.
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    headers: { Accept: directoryType },
  }).catch(() => null);
  const failure = () =>
    new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  if (
    upstream?.status !== 200 ||
    upstream.headers.get("content-type") !== directoryType
  )
    return failure();
  const headers = new Headers({
    "Content-Type": directoryType,
    "Cache-Control": "public, max-age=300, no-transform",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers":
      "Signature, Signature-Input, Content-Digest",
    "X-Content-Type-Options": "nosniff",
  });
  for (const name of ["Signature", "Signature-Input", "Content-Digest"]) {
    const value = upstream.headers.get(name);
    if (!value) return failure();
    headers.set(name, value);
  }
  return new Response(
    request.method === "HEAD" ? null : await upstream.arrayBuffer(),
    { headers },
  );
}
