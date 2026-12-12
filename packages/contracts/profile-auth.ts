// Public metadata for the standalone agent profile only. Clerk issues MCP grants.
const issuer = "https://api.eachid.dev";
const registration = issuer + "/oauth/register";
const guide = "https://eachid.dev/auth.md";

export const profileAuthorization = {
  issuer,
  registration_endpoint: registration,
  token_endpoint: issuer + "/oauth/token",
  grant_types_supported: ["client_credentials"],
  response_types_supported: [],
  token_endpoint_auth_methods_supported: ["client_secret_basic"],
  scopes_supported: ["agent:profile"],
  service_documentation: guide,
  agent_auth: {
    skill: guide,
    registration_endpoint: registration,
    grant_types_supported: ["client_credentials"],
    scopes_supported: ["agent:profile"],
    resource: issuer + "/v1/agent-profile",
  },
};
