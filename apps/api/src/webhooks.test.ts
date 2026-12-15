import { expect, test } from "bun:test";
import { publicAddress } from "./webhooks";

test("delivery targets must resolve to public IPv4", () => {
  for (const ip of [
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "10.0.2.5",
    "192.168.0.1",
    "172.17.0.1",
    "100.64.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "255.255.255.255",
    "198.18.1.1",
    "not an address",
  ])
    expect(publicAddress(ip)).toBe(false);
  expect(publicAddress("1.1.1.1")).toBe(true);
});
