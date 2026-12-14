import type { Phase, Usage, SessionCost } from "@eachid/contracts/browser";
import { z } from "zod";

const usageSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  input_tokens_details: z
    .object({
      cached_tokens: z.number().default(0),
      cache_write_tokens: z.number().default(0),
    })
    .optional(),
  output_tokens_details: z
    .object({ reasoning_tokens: z.number().default(0) })
    .optional(),
});
export function price(phase: Phase, raw: unknown): Usage {
  const u = usageSchema.parse(raw);
  const input = u.input_tokens,
    output = u.output_tokens,
    cached = u.input_tokens_details?.cached_tokens ?? 0,
    writes = u.input_tokens_details?.cache_write_tokens ?? 0;
  // Reasoning is already included in output.
  const usd =
    ((input - cached - writes) * 0.1 +
      cached * 0.01 +
      writes * 0.125 +
      output * 0.5) /
    1e6;
  return {
    phase,
    input,
    output,
    cached,
    writes,
    reasoning: u.output_tokens_details?.reasoning_tokens ?? 0,
    usd,
  };
}
const amount = z
  .union([z.number(), z.string().min(1)])
  .transform(Number)
  .pipe(z.number().finite().nonnegative());
const settled = z.object({
  status: z.literal("stopped"),
  browserCost: amount,
  proxyCost: amount,
  proxyUsedMb: amount,
});
export const pending = (phase: Phase): SessionCost => ({
  phase,
  browser: 0,
  proxy: 0,
  mb: 0,
  pending: true,
});
export type CloudConfig = {
  browserKey: string;
  openaiKey: string;
  owner: string;
  concurrency: number;
  proxyCountry: string;
  testOrigins: string[];
};
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export function providers(config: CloudConfig, send: Fetch = fetch) {
  const base = "https://api.browser-use.com/api/v4/browsers";
  async function browser(path: string, method = "GET", body?: unknown) {
    const res = await send(base + path, {
      method,
      redirect: "error",
      headers: {
        "X-Browser-Use-API-Key": config.browserKey,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw Error("Browser service unavailable");
    return res.json();
  }
  return {
    async viewer(id: string) {
      const result = z
        .object({ status: z.literal("active"), liveUrl: z.url() })
        .parse(await browser("/" + id));
      const url = new URL(result.liveUrl);
      if (url.protocol !== "https:") throw Error("Invalid viewer");
      return result.liveUrl;
    },
    async start(id: string, phase: Phase, test: boolean) {
      return z
        .object({ id: z.uuid(), cdpUrl: z.string().startsWith("wss://") })
        .parse(
          await browser("", "POST", {
            timeout: 6,
            proxyCountryCode: config.proxyCountry,
            enableRecording: false,
            solveCaptchas: test,
            metadata: { job: id, phase },
          }),
        );
    },
    async stop(id: string, phase: Phase): Promise<SessionCost> {
      // A closed CDP connection alone leaves a billable browser running.
      try {
        await browser("/" + id, "PATCH", { action: "stop" });
      } catch {
        /* Already stopped or unavailable. Recheck below. */
      }
      const result = settled.safeParse(await browser("/" + id));
      if (!result.success) return pending(phase);
      return {
        phase,
        browser: result.data.browserCost,
        proxy: result.data.proxyCost,
        mb: result.data.proxyUsedMb,
        pending: false,
      };
    },
    async decide(phase: Phase, controls: string[], signal: AbortSignal) {
      const res = await send("https://api.openai.com/v1/responses", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        headers: {
          Authorization: "Bearer " + config.openaiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-6-luna",
          reasoning: { effort: "high" },
          store: false,
          max_output_tokens: 2048,
          instructions:
            "Choose the next single UI action for the named phase of an approved account task. Fill empty required fields before submitting. Use only supplied options. Choose pause when unsure. Never guess credentials.",
          input: JSON.stringify({ phase, controls }),
          text: {
            format: {
              type: "json_schema",
              name: "choice",
              strict: true,
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["action"],
                properties: {
                  action: { type: "string", enum: [...controls, "pause"] },
                },
              },
            },
          },
        }),
      });
      if (!res.ok) throw Error("Model unavailable");
      const result = (await res.json()) as {
        usage: unknown;
        output?: Array<{ type: string; content?: Array<{ text?: string }> }>;
      };
      let action = "pause";
      try {
        const chosen = JSON.parse(
          result.output?.find((o) => o.type === "message")?.content?.[0]
            ?.text ?? "",
        ).action;
        if (controls.includes(chosen)) action = chosen;
      } catch {
        /* A refused or truncated answer still costs tokens. */
      }
      return { action, usage: price(phase, result.usage) };
    },
  };
}
