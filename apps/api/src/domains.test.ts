import { expect, test } from "bun:test";
import { checkDelay, checkRouting, createConnectLink, domainSetup, hasOwnershipProof, normalizeDomain, routeValue } from "./domains";

test("pending DNS checks back off and healthy domains stay monitored", () => {
  expect([1, 2, 3, 4, 11, 12].map(checkDelay)).toEqual([2, 4, 8, 16, 1440, 1440]);
  expect(checkDelay(0)).toBe(360);
});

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

const domain = {
  id: crypto.randomUUID(), workspaceId: crypto.randomUUID(), name: "mail.example.com",
  challenge: "test-value", createdAt: new Date(), verifiedAt: null,
  firstVerifiedAt: null, lastCheckedAt: null, nextCheckAt: new Date(), checkFailures: 0, disconnectedAt: null,
  routeKey: "abcdef1234567890", routingVerifiedAt: null,
};
const zoneResolver = (zone: string, nameservers: string[]) => async (url: URL) => {
  expect(url.origin).toBe("https://cloudflare-dns.com");
  const type = url.searchParams.get("type");
  if (type === "MX" || type === "TXT") return Response.json({ Status: 0 });
  if (type === "SOA") {
    expect(url.searchParams.get("name")).toBe("_eachid.mail.example.com");
    return Response.json({ Status: 3, Authority: [{ name: zone + ".", type: 6, data: "ns.example. hostmaster.example. 1 60 60 60 60" }] });
  }
  expect(type).toBe("NS");
  expect(url.searchParams.get("name")).toBe(zone);
  return Response.json({ Status: 0, Answer: nameservers.map((data) => ({ name: zone, data, type: 2 })) });
};

test("relative hosts follow authoritative zones even for delegated subdomains", async () => {
  const setup = await domainSetup(domain, true, zoneResolver("example.com",
    ["dns1.registrar-servers.com.", "dns2.registrar-servers.com."]));
  expect(setup.provider).toEqual({ name: "Namecheap", settingsUrl: "https://ap.www.namecheap.com/domains/domaincontrolpanel/example.com/advancedns" });
  expect(setup.record).toEqual({ type: "TXT", name: "_eachid.mail.example.com", host: "_eachid.mail", value: "eachid-verification=test-value", ttl: "Automatic", present: false });
  expect(setup.automatic).toBe(true);
  const delegated = await domainSetup({ ...domain, verifiedAt: new Date() }, true,
    zoneResolver("mail.example.com", ["joe.ns.cloudflare.com."]));
  expect(delegated.provider.name).toBe("Cloudflare");
  expect(delegated.record.host).toBe("_eachid");
  expect(delegated.automatic).toBe(false);
  expect(delegated.routing.status).toBe("pending");
  expect(delegated.routing.records.every(r => r.host === "@")).toBe(true);
  expect(setup.routing.records.every(r => r.host === "mail")).toBe(true);
});

test("one correct TXT and both exclusive MX targets activate a domain", async () => {
  const txt = { name: domain.name, type: 16, data: '"' + routeValue(domain) + '"' };
  const mx = [1, 2].map(n => ({ name: domain.name + ".", type: 15, data: "0 MX" + n + ".forwardemail.net." }));
  const status = async (...Answer: (typeof txt)[]) => (await checkRouting(domain, resolver({Status: 0, Answer}))).status;
  expect(await status(txt, ...mx, {...txt,data:"v=spf1 -all"})).toBe("ready");
  expect(await status(txt, mx[0])).toBe("pending");
  const wrongPriority = { ...mx[0], data: "10 mx1.forwardemail.net." };
  expect(await status(txt, wrongPriority, mx[1])).toBe("conflict");
  const partial = await domainSetup(domain, false, resolver({ Status: 0, Answer: [txt, wrongPriority, mx[1]] }));
  expect(partial.routing.records.map(r => r.present)).toEqual([true, false, true]);
  const outage = await domainSetup(domain, false, resolver({ Status: 2 }));
  expect(outage.record.present).toBeNull();
  expect(outage.routing.records.map(r => r.present)).toEqual([null, null, null]);
  expect(await status(...mx, {...txt,name:"another.example.com"})).toBe("pending");
  expect(await status(...mx, {...txt,data:"forward-email=elsewhere@example.com"})).toBe("conflict");
  expect(await status(txt, ...mx, {...mx[0],data:"10 old.example.com."})).toBe("conflict");
  expect(await status(txt, ...mx, {...txt,data:"forward-email=elsewhere@example.com"})).toBe("conflict");
});

test("missing, foreign, and untrusted DNS information produce a usable manual record", async () => {
  for (const resolve of [resolver({ Status: 2 }), zoneResolver("attacker.example", [])]) {
    const { record, zone, provider, automatic } = await domainSetup(domain, true, resolve);
    expect(record.name).toBe("_eachid.mail.example.com");
    expect(record.host).toBeNull();
    expect(zone).toBeNull();
    expect(provider.settingsUrl).toBeNull();
    expect(automatic).toBe(false);
  }
  const spoof = await domainSetup(domain, false, zoneResolver("example.com", ["joe.ns.cloudflare.com.evil.example."]));
  expect(spoof.provider.settingsUrl).toBeNull();
  expect(spoof.record.host).toBe("_eachid.mail");
});

test("Entri signs and requests exactly one workspace TXT record before returning a hosted consent link", async () => {
  const dnsRecords = [{ type: "TXT", host: "_eachid.mail", value: "eachid-verification=abc", ttl: 300 }];
  const paths: string[] = [];
  const send = async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe("https://api.goentri.com");
    expect(init.redirect).toBe("error");
    const body = JSON.parse(String(init.body));
    paths.push(url.pathname);
    if (url.pathname === "/token") {
      expect(body).toEqual({ applicationId: "app", secret: "test", product: "connect", domain: "example.com", dnsRecords });
      return Response.json({ auth_token: "temporary" });
    }
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer temporary");
    expect(body).toEqual({ applicationId: "app", config: { prefilledDomain: "example.com", dnsRecords, checkConflicts: true } });
    return Response.json({ link: "https://app.goentri.com/share/testlink" });
  };
  const config = { applicationId: "app", secret: "test" };
  expect(await createConnectLink(config, "example.com", dnsRecords[0], send)).toBe("https://app.goentri.com/share/testlink");
  expect(paths).toEqual(["/token", "/sharing/connect"]);
  await expect(createConnectLink(config, "example.com", dnsRecords[0], async (url) => Response.json(
    url.pathname === "/token" ? { auth_token: "test" } : { link: "https://unknown.example/share/test" }))).rejects.toThrow();
});
