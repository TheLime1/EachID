import type { ClerkClient } from "@clerk/backend";
import { mcpUrl } from "@eachid/contracts/mcp";
import type { McpAuth } from "./documentation-mcp";

export function clerkMcpAuth(
  verifier: Pick<ClerkClient["idPOAuthAccessToken"], "verify">,
  publishableKey: string,
  resource = mcpUrl,
): McpAuth {
  // Use the configured Clerk instance, never a Host or Origin supplied by a caller.
  const domain = Buffer.from(publishableKey.split("_")[2] ?? "", "base64")
    .toString("utf8")
    .replace(/\$$/, "");
  if (!/^[a-z0-9.-]+$/i.test(domain))
    throw new Error("Invalid Clerk frontend domain");
  const url = new URL(resource);
  if (
    resource !== url.origin + "/mcp" ||
    (url.protocol !== "https:" &&
      !["localhost", "127.0.0.1"].includes(url.hostname))
  ) {
    throw new Error(
      "MCP_RESOURCE_URL must be an HTTPS endpoint ending in /mcp",
    );
  }
  return {
    resource,
    issuer: "https://" + domain,
    async verify(token, audience) {
      try {
        const grant = await verifier.verify(token, { audience });
        if (
          grant.revoked ||
          grant.expired ||
          !grant.aud?.includes(audience) ||
          !grant.subject.startsWith("user_") ||
          !grant.clientId
        )
          return null;
        return { userId: grant.subject, scopes: grant.scopes, clientId: grant.clientId, id: grant.id };
      } catch {
        // Never echo a bearer or upstream authentication error to the MCP client.
        return null;
      }
    },
  };
}
