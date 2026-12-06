import { expect, test } from "bun:test";
import api from "./index";
import { identities, identitySchema } from "@eashid/contracts";
test("versioned demo endpoint returns the fixture identities", async () => {
  const res = await api.fetch(new Request("http://localhost/v1/identities"));
  expect(res.status).toBe(200);
  expect(identitySchema.array().parse(await res.json())).toEqual(identities);
});
