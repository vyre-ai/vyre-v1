// A swarm (modules/engine/swarm.ts): one job over a long list, done by many helpers after one press. Spread into the engine manifest.
import { read, t, write } from "../packages/contracts/src/index.ts";
import type { CapabilityDef } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const threadT = { threadId: id.thread };

export const swarmCapabilities: CapabilityDef[] = [
  write("engine.swarm.start", "Do one job over a long list with many helpers; a person presses Start", {
    in: {
      ...threadT,
      title: t.str({ maxLength: 80 }),
      instruction: t.str({ maxLength: 20_000 }),
      items: t.arr(t.str({ maxLength: 500 })),
      perHelper: t.opt(t.int()),
      atOnce: t.opt(t.int()),
      maxUsd: t.opt(t.num()),
    },
    out: { swarmId: t.str(), taskId: id.task, helpers: t.int() },
    on: ["thread", "/threadId"],
    level: "use",
    tool: "chats",
    mcpName: "start_swarm",
    agent: { planMode: "blocked", blocks: ["model_switch", "helper"] },
    offline: "online",
    // each ask is a card of its own, and nothing runs until a person presses Start
    idem: "none",
    risk: "low",
  }),
  write("engine.swarm.stop", "Stop a swarm: its working helpers stop and no more start. Only the person who pressed Start, or an admin", {
    in: { swarmId: t.str({ maxLength: 60 }) },
    out: { stopped: t.bool() },
    emits: ["turn.cancelled"],
    agent: false,
    offline: "online",
    idem: "natural",
    risk: "low",
  }),
  read("engine.swarm.get", "The swarms of a chat: how far each has got", {
    in: { ...threadT },
    out: { swarms: t.arr(t.rec()) },
    on: ["thread", "/threadId"],
    level: "view",
  }),
  write("engine.swarm.claim", "May this helper start go past the chat's turn limit because a running swarm covers it (chat.helper.start's own call)", {
    in: { ...threadT, title: t.str({ maxLength: 120 }), instruction: t.str({ maxLength: 100_000 }), key: t.opt(t.str({ maxLength: 120 })) },
    out: { covered: t.bool(), refused: t.opt(t.str()) },
    agent: false,
    offline: "online",
    // each helper the engine lets through takes a place of its own
    idem: "none",
    risk: "low",
  }),
];
