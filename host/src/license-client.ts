// The Space's one way to Vyre's license service: a Send for the kernel's activation (host/src/license-activate.ts).
// The fetch is given, so the host passes its guarded one and this file opens no connection of its own. Only the five
// fields of the request go out, as JSON, to two fixed paths. A reply is read as data and checked field by field.
import type { ActivationRequest, Refusal, Reply, Send } from "./license-activate.ts";
import { MAX_LICENSE_FILE_BYTES } from "../../kernel/src/license/file.ts";

export type LicenseFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string> }>;

const REFUSALS: readonly Refusal[] = ["unknown_code", "code_in_use", "bad_request", "rate_limited", "revoked"];
const isRefusal = (v: unknown): v is Refusal => typeof v === "string" && (REFUSALS as readonly string[]).includes(v);

/** A thrown error here means "could not reach Vyre": the kernel reports it as offline and tries again later. */
export class LicenseUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LicenseUnreachable";
  }
}

export function createLicenseSend(o: { baseUrl: string; fetch: LicenseFetch }): Send {
  const base = o.baseUrl.replace(/\/+$/, "");
  const local = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(base);
  if (!base.startsWith("https://") && !local) throw new Error("The license service address must start with https://.");
  return async (path, req: ActivationRequest): Promise<Reply> => {
    const body = JSON.stringify({ code: req.code, spaceKey: req.spaceKey, seats: req.seats, version: req.version, nonce: req.nonce, sig: req.sig });
    let res: Awaited<ReturnType<LicenseFetch>>;
    try {
      res = await o.fetch(`${base}/v1/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body });
    } catch (e) {
      throw new LicenseUnreachable(e instanceof Error ? e.message : "the license service could not be reached");
    }
    if (res.status >= 500) throw new LicenseUnreachable(`the license service answered ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_LICENSE_FILE_BYTES * 2) throw new LicenseUnreachable("the license service sent too much");
    let j: { license?: unknown; revoked?: unknown; error?: unknown };
    try {
      j = JSON.parse(text) as typeof j;
    } catch {
      throw new LicenseUnreachable("the license service sent something that is not JSON");
    }
    if (res.status === 429) return { kind: "refused", reason: "rate_limited" };
    if (res.status === 200 && typeof j.license === "string") return { kind: "license", file: j.license };
    if (res.status === 200 && typeof j.revoked === "string") return { kind: "revoked", record: j.revoked };
    if (res.status >= 400 && isRefusal(j.error)) return { kind: "refused", reason: j.error };
    throw new LicenseUnreachable("the license service answered in a way this version does not understand");
  };
}
