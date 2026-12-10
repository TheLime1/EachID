import { expect, test } from "bun:test";
import { hasOwnershipProof, normalizeDomain } from "./domains";

const proof = { name: "_eachid.example.com", value: "eachid-verification=token" };
const resolver = (body: unknown) => async () => Response.json(body);

test("domain challenges accept DNS hostnames and canonicalize IDNs", () => {
  expect(normalizeDomain("BÜCHER.Example.")).toBe("xn--bcher-kva.example");
  for (const input of ["localhost", "$HOME.com", "*.example.com", "example.com/path", "1.2.3.4", "bad..example"]) {
    expect(normalizeDomain(input)).toBeNull();
  }
});

test("only the requested TXT owner and full value can establish ownership", async () => {
  const answers = [
    { name: proof.name, type: 5, data: proof.value },
    { name: "different.example.com", type: 16, data: proof.value },
    { name: proof.name, type: 16, data: '"prefix-' + proof.value + '"' },
  ];
  expect(await hasOwnershipProof(proof, resolver({ Status: 0, Answer: answers }))).toBe(false);
  const ok = { name: proof.name.toUpperCase() + ".", type: 16, data: '"eachid-verification=" "token"' };
  expect(await hasOwnershipProof(proof, resolver({ Status: 0, Answer: [ok] }))).toBe(true);
});

test("NXDOMAIN means pending; resolver outages and truncated answers are retryable", async () => {
  expect(await hasOwnershipProof(proof, resolver({ Status: 3 }))).toBe(false);
  for (const answer of [{ Status: 2 }, { Status: 0, TC: true }]) {
    await expect(hasOwnershipProof(proof, resolver(answer))).rejects.toThrow();
  }
});
