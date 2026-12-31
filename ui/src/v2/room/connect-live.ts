// A service to connect as the Vault has it, and the calls that answer it. Where the key goes and which version of the service it is for go back as the card showed them, so the Vault can refuse when they changed.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { askTask } from "./ask-task.ts";
import type { ConnectNeed, ConnectTold } from "./queries.ts";

type Card = CapMap["vault.connect_card.get"]["out"]["card"];
type Request = CapMap["vault.requests.get"]["out"]["request"];

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const requestId = (i: unknown): { requestId: string } => ({ requestId: str(obj(i)["id"]) });

/** What the card says of itself; why it was asked and whether it was asked of this person stand on the request. */
function needOf(c: Card, r: Request | null): ConnectNeed {
  return {
    state: c.state,
    title: c.service.title,
    revision: c.service.revision,
    hosts: (c.checksWith ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    by: c.agentId ?? r?.requester.id ?? "",
    reason: r?.reason ?? "",
    mine: c.mayFill,
    own: r?.askedYou === true,
    again: r?.askedYou === true && r.state === "declined",
    fields: c.fields,
    ...(c.service.site ? { site: c.service.site } : {}),
    ...(c.choice ? { choice: { label: c.choice.label, options: c.choice.options.map(({ value, label, hosts, revision }) => ({ value, label, hosts, revision })) } } : {}),
    ...(c.problem ? { problem: c.problem } : {}),
    ...(c.admin ? { admin: c.admin.id } : {}),
    ...(c.have ? { saved: c.have.keptIn } : {}),
    ...(c.keptIn ? { keptIn: c.keptIn } : {}),
    ...(c.notice ? { notice: c.notice } : {}),
    ...(c.untested ? { untested: true } : {}),
    ...(c.addedBy ? { addedBy: c.addedBy } : {}),
  };
}

export const needConnect: LiveMap = {
  cap: "vault.connect_card.get",
  input: requestId,
  out: async (raw, i, _also, call): Promise<ConnectNeed> => {
    // without the reason the card still says what it is and where the key goes
    const got = call ? ((await call("vault.requests.get", requestId(i)).catch(() => null)) as CapMap["vault.requests.get"]["out"] | null) : null;
    const need = needOf((raw as CapMap["vault.connect_card.get"]["out"]).card, got?.request ?? null);
    const over = need.state === "connected" || need.state === "later" || need.state === "gone";
    return call && !over ? { ...need, ...(await askTask(call, requestId(i).requestId)) } : need;
  },
};

/** What everybody in the chat may know of it: which service, of whom it was asked, and how it stands. */
export const connectTold: LiveMap = {
  cap: "vault.connect_card.line",
  input: requestId,
  out: (raw): ConnectTold => {
    const l = raw as CapMap["vault.connect_card.line"]["out"];
    return { state: l.state, title: l.service, ...(l.asker ? { asker: l.asker } : {}) };
  },
};

const ok = (): { ok: boolean } => ({ ok: true });
export const connectActs: NonNullable<LiveMaps["act"]> = {
  "room.connect.give": {
    cap: "vault.connect_card.submit",
    input: (i) => {
      const { hosts, revision, choice, values, saved } = obj(i);
      return { ...requestId(i), hosts, revision, ...(choice ? { choice } : {}), ...(saved === true ? { useSaved: true } : { fields: values }) };
    },
    out: ok,
  },
  "room.connect.ask": { cap: "vault.connect_card.ask_admin", input: (i) => ({ ...requestId(i), ...(str(obj(i)["admin"]) ? { admin: str(obj(i)["admin"]) } : {}) }), out: ok },
  "room.connect.again": { cap: "vault.connect_card.reopen", input: requestId, out: ok },
};
