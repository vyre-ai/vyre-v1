// What the fill and the check share: the one thing a signed-in app does that a plain call does not, handing the person's key to the server so their Mine Vault items open.
import { openBundle, heldKeyOf, wipeOpened, toBase64 } from "../../client/src/crypto/keys.ts";
import type { KeyBundle } from "../../client/src/crypto/keys.ts";

type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool

/** Opens the person's own key bundle with their password, as the app does after sign-in, and gives the key to the server for this session (the server keeps it in memory only, so it is asked again after every restart). */
export async function unlockVault(base: string, token: string, password: string): Promise<{ ok: boolean; why?: string }> {
  const r = await fetch(`${base}/v1/identity/keys_get`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ idempotencyKey: `keys:${Date.now()}` }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  const keys = (b.data?.keys ?? null) as KeyBundle | null;
  if (r.status !== 200 || !keys) return { ok: false, why: `keys_get HTTP ${r.status} ${b.error?.code ?? ""}` };
  let opened;
  try {
    opened = await openBundle(password, keys);
  } catch (e) {
    return { ok: false, why: `the key bundle did not open with the password (${(e as { code?: string }).code ?? "error"})` };
  }
  const put = await fetch(`${base}/local/vault/key/unlock`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ key: toBase64(heldKeyOf(opened)) }),
  });
  wipeOpened(opened);
  return put.status === 204 ? { ok: true } : { ok: false, why: `unlock HTTP ${put.status}` };
}
