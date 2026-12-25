// The live map of the Automations list: each name in queries.ts to one capability.
import type { CapMap } from "../../../../generated/types.ts";
import { knowFaces } from "../faces/shapes.ts";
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

export const maps: LiveMaps = {
  get: {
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
    "autos.main": { cap: "threads.main", input: (i) => ({ agentId: (i as { agentId: string }).agentId }), out: (a) => ({ threadId: (a as CapMap["threads.main"]["out"]).thread.threadId }) },
    "autos.say": {
      cap: "chat.post",
      input: (i) => {
        const x = i as { threadId: string; text: string; key: string };
        return { threadId: x.threadId, body: x.text, idempotencyKey: x.key };
      },
      out: (a) => ({ ok: !!(a as CapMap["chat.post"]["out"]).message }),
    },
  },
};
