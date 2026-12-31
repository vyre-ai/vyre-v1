// A missing key as the Vault has it, and the calls that answer it. Which folder an agent can use is the access module's own answer, never a list of names.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall, LiveMap, LiveMaps } from "../provider/types.ts";
import { askTask } from "./ask-task.ts";
import type { KeyNeed } from "./queries.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The first shared folder this agent can use a key from. */
async function folderFor(call: LiveCall, agent: string): Promise<string | undefined> {
  const { folders } = (await call("vault.folders.list", { scope: "shared" })) as CapMap["vault.folders.list"]["out"];
  for (const f of folders) {
    const got = (await call("access.clears", { principal: { kind: "agent", id: agent }, target: { type: "vault_folder", id: f.id } })) as CapMap["access.clears"]["out"];
    if (got.clears) return f.id;
  }
  return undefined;
}

export const needKey: LiveMap = {
  cap: "vault.requests.get",
  input: (i) => ({ requestId: str(obj(i)["id"]) }),
  out: async (raw, _i, _also, call): Promise<KeyNeed> => {
    const r = (raw as CapMap["vault.requests.get"]["out"]).request;
    const need: KeyNeed = { name: r.name, reason: r.reason ?? "", by: r.requester.id, fields: r.fields, state: r.state, own: r.askedYou === true, mine: false };
    if (r.state !== "waiting" || !call) return need;
    Object.assign(need, await askTask(call, r.id));
    const { requests } = (await call("vault.requests.list", { mine: false, state: "waiting" })) as CapMap["vault.requests.list"]["out"];
    if (!requests.some((x) => x.id === r.id)) return need;
    // folders that cannot be read are not "none": only the person asked goes on without one, since their own Vault can keep the key
    const unread = (e: unknown): undefined => {
      if (!need.own) throw e;
      return undefined;
    };
    const folder = r.folderId ?? (await folderFor(call, r.requester.id).catch(unread));
    return { ...need, mine: true, ...(folder ? { folder } : {}) };
  },
};

const ok = (): { ok: boolean } => ({ ok: true });
export const needActs: NonNullable<LiveMaps["act"]> = {
  "room.key.give": {
    cap: "vault.requests.fulfil",
    input: (i) => ({ requestId: str(obj(i)["id"]), ...(str(obj(i)["folder"]) ? { folderId: str(obj(i)["folder"]) } : {}), fields: obj(i)["values"], audience: obj(i)["audience"] === "anyone" ? "anyone" : "asker" }),
    out: ok,
  },
  "room.key.no": { cap: "vault.requests.decline", input: (i) => ({ requestId: str(obj(i)["id"]) }), out: ok },
  // the same request makes the same folder, however often it is pressed
  "room.key.folder": { cap: "vault.folders.create", input: (i) => ({ name: str(obj(i)["name"]), scope: "shared", idempotencyKey: `kr-${str(obj(i)["id"])}-team` }), out: ok },
};
