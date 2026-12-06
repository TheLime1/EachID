import { identitySchema } from "@eashid/contracts";
export async function listIdentities(baseUrl: string) {
  const response = await fetch(new URL("/v1/identities", baseUrl));
  if (!response.ok)
    throw new Error(`Identity request failed (${response.status})`);
  return identitySchema.array().parse(await response.json());
}
