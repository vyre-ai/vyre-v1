// Slice 3, the host's transport to the license service.
import test from "node:test";
import assert from "node:assert/strict";
import { createLicenseSend, LicenseUnreachable } from "../src/license-client.ts";
import type { LicenseFetch } from "../src/license-client.ts";
import type { ActivationRequest } from "../src/license-activate.ts";

const req: ActivationRequest = { code: "ABCD-EFGH-IJKL-MNOP", spaceKey: "k".repeat(43), seats: 3, version: "2.0.0", nonce: "n".repeat(22), sig: "s" };
const reply = (status: number, body: unknown): LicenseFetch => async () => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

test("the request carries only the five fields, as JSON, to the fixed path", async () => {
  const seen: Array<{ url: string; body: string; method: string }> = [];
  const send = createLicenseSend({
    baseUrl: "https://license.example/",
    fetch: async (url, init) => {
      seen.push({ url, body: init.body, method: init.method });
      return { status: 200, text: async () => JSON.stringify({ license: "FILE" }) };
    },
  });
  assert.deepEqual(await send("renew", { ...req, extra: "no" } as ActivationRequest), { kind: "license", file: "FILE" });
  assert.equal(seen[0]?.url, "https://license.example/v1/renew");
  assert.equal(seen[0]?.method, "POST");
  assert.deepEqual(Object.keys(JSON.parse(seen[0]?.body ?? "{}")).sort(), ["code", "nonce", "seats", "sig", "spaceKey", "version"]);
});

test("replies are read as data: a file, a cancellation, or a named refusal", async () => {
  const at = (f: LicenseFetch) => createLicenseSend({ baseUrl: "https://l.example", fetch: f });
  assert.deepEqual(await at(reply(200, { revoked: "REC" }))("renew", req), { kind: "revoked", record: "REC" });
  assert.deepEqual(await at(reply(404, { error: "unknown_code" }))("activate", req), { kind: "refused", reason: "unknown_code" });
  assert.deepEqual(await at(reply(409, { error: "code_in_use" }))("activate", req), { kind: "refused", reason: "code_in_use" });
  assert.deepEqual(await at(reply(429, {}))("activate", req), { kind: "refused", reason: "rate_limited" });
});

test("anything else means Vyre could not be reached, so the Space reports offline and goes on", async () => {
  const at = (f: LicenseFetch) => createLicenseSend({ baseUrl: "https://l.example", fetch: f });
  for (const f of [
    reply(503, {}),
    reply(200, "not json"),
    reply(200, { license: 5 }),
    reply(400, { error: "something_new" }),
    reply(200, "x".repeat(40_000)),
    async () => {
      throw new Error("ECONNREFUSED");
    },
  ])
    await assert.rejects(at(f)("renew", req), LicenseUnreachable);
});

test("the service address must be https, or a local one for development", () => {
  assert.throws(() => createLicenseSend({ baseUrl: "http://license.example", fetch: reply(200, {}) }));
  assert.throws(() => createLicenseSend({ baseUrl: "ftp://x", fetch: reply(200, {}) }));
  assert.doesNotThrow(() => createLicenseSend({ baseUrl: "http://127.0.0.1:8787", fetch: reply(200, {}) }));
  assert.doesNotThrow(() => createLicenseSend({ baseUrl: "https://license.example", fetch: reply(200, {}) }));
});
