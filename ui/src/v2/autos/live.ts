// The live map of the Automations list: each name in queries.ts to one capability.
import { mintUuid } from "../../../../lib/ids.ts";
import type { CapMap } from "../../../../generated/types.ts";
import { connectorOpening, readyToBuild } from "../../../../lib/connector-build.ts";
import { knowFaces } from "../faces/shapes.ts";
import { DataError } from "../provider/types.ts";
import type { LiveMaps } from "../provider/types.ts";
import type { Auto, Keeper } from "./queries.ts";
import { chiefRow } from "../../../../lib/agent-kind.ts";

type Row = CapMap["automations.list"]["out"]["automations"][number] & Pick<Auto, "missed" | "failedInRow">;

const auto = (a: Row): Auto => ({
  id: a.id,
  name: a.name,
  ownerId: a.ownerId,
  status: a.status,
  when: a.when ?? "",
  does: a.does ?? "",
  usesAi: a.usesAi === true,
  ...(a.keeper !== undefined ? { keeper: a.keeper } : {}),
  next: a.next ?? [],
  ...(a.lastRun !== undefined ? { last: a.lastRun.status } : {}),
  ...(a.missed !== undefined ? { missed: { count: a.missed.count, why: a.missed.why } } : {}),
  ...(a.failedInRow !== undefined ? { failedInRow: a.failedInRow } : {}),
});

const idOf = (i: unknown): string => (i as { id: string }).id;
/** A new one each press, so two presses are two asks and a resend is one. */
const once = (what: string, id: string): string => `${what}-${id}-${mintUuid()}`;
const done = (): { ok: boolean } => ({ ok: true });

export const maps: LiveMaps = {
  get: {
    "autos.suggestion": { cap: "automations.home", input: () => ({}), out: (a) => (a as { suggestion?: unknown }).suggestion ?? null },
    "autos.one": {
      cap: "automations.get",
      input: (i) => ({ automationId: idOf(i) }),
      out: (a) => {
        const o = a as CapMap["automations.get"]["out"];
        return { canEdit: o.canEdit !== false, kind: o.automation.kind, ownerId: o.automation.ownerId };
      },
    },
    "autos.list": {
      cap: "automations.list",
      input: () => ({ limit: 200 }),
      out: (a) => {
        const o = a as CapMap["automations.list"]["out"];
        return { rows: o.automations.map(auto), total: o.total ?? o.automations.length };
      },
    },
    "autos.keepers": {
      cap: "agents.list",
      input: () => ({ limit: 500 }),
      out: (a) => {
        const rows = (a as CapMap["agents.list"]["out"]).agents;
        knowFaces(rows);
        return { keepers: rows.map((x): Keeper => ({ id: x.agentId, name: x.name, face: x.face, assistant: x.kind === "assistant", chief: x.chief === true, ownerId: x.ownerId })) };
      },
    },
    "autos.assistant": {
      cap: "agents.list",
      input: () => ({ section: "personal", limit: 100 }),
      out: (a) => {
        const me = chiefRow((a as CapMap["agents.list"]["out"]).agents);
        return me ? { id: me.agentId, name: me.name } : null;
      },
    },
  },
  act: {
    /* the handle comes from the Vault, which never sends a value; the press is what lets the agent be given the builder role, as on the Vault row */
    "autos.suggestion.opening": {
      cap: "vault.item.get",
      input: async (i, call) => {
        const { itemId, agentId } = i as { itemId: string; agentId: string };
        try {
          await readyToBuild((cap, input) => call!(cap as never, input as never), agentId, itemId);
        } catch (e) {
          /* its own refusals are already one sentence for the person; a server refusal keeps its code */
          if ((e as { code?: unknown }).code !== undefined || e instanceof TypeError) throw e;
          throw new DataError((e as Error).message);
        }
        return { itemId };
      },
      out: (a) => {
        const item = (a as { item?: { handle?: string; name?: string } }).item;
        if (!item?.handle) throw new DataError("Vyre could not find that Vault item. It may have moved to Trash.");
        return { text: connectorOpening({ name: item.name ?? "this app", handle: item.handle }) };
      },
    },
    "autos.suggestion.yes": { cap: "automations.connector_offer.accept", input: (i) => ({ itemId: (i as { itemId: string }).itemId }), out: done },
    "autos.suggestion.no": { cap: "automations.connector_offer.decline", input: (i) => ({ itemId: (i as { itemId: string }).itemId }), out: done },
    "autos.main": { cap: "threads.main", input: (i) => ({ agentId: (i as { agentId: string }).agentId }), out: (a) => ({ threadId: (a as CapMap["threads.main"]["out"]).thread.threadId }) },
    "autos.say": {
      cap: "chat.post",
      input: (i) => {
        const x = i as { threadId: string; text: string; key: string };
        return { threadId: x.threadId, body: x.text, idempotencyKey: x.key };
      },
      out: (a) => ({ ok: !!(a as CapMap["chat.post"]["out"]).message }),
    },
    "autos.rename": { cap: "automations.update", input: (i) => ({ automationId: idOf(i), name: (i as { name: string }).name }), out: done },
    "autos.copy": {
      cap: "automations.create",
      input: async (i, call) => {
        const id = idOf(i);
        const { automation } = (await call!("automations.get", { automationId: id })) as CapMap["automations.get"]["out"];
        return { name: `${automation.name} (copy)`, definition: automation.definition, copyOf: id, idempotencyKey: once("copy", id) };
      },
      out: done,
    },
    "autos.setEnabled": { cap: "automations.set_enabled", input: (i) => ({ automationId: idOf(i), enabled: (i as { enabled: boolean }).enabled }), out: done },
    "autos.runNow": { cap: "automations.run", input: (i) => ({ automationId: idOf(i), idempotencyKey: once("run", idOf(i)) }), out: done },
    "autos.delete": { cap: "automations.delete", input: (i) => ({ automationId: idOf(i) }), out: done },
  },
};
