// A heart on an agent's answer (design part 38), declared here and spread into the memory manifest.
import { t, write } from "../packages/contracts/src/index.ts";
import type { CapabilityDef, Schema } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

/** How a lesson came to be, for reading: a correction, or a heart on an answer. */
export const lessonFrom = t.enm("edit", "refuse", "reverse", "rewrite", "heart");

export const heartCapabilities = (factRow: Schema): CapabilityDef[] => [
    write(
      "memory.hearts.learn",
      "Keep one lesson from a heart the caller put on an agent's answer, on their own account and inside their daily quota. The heart itself comes in as an event; asked again after a stop it makes nothing twice, and later means ask again",
      {
        in: {
          threadId: id.thread,
          messageId: id.message,
          account: t.opt(
            t.obj(
              {
                ref: t.str(),
                driver: t.str(),
                kind: t.opt(t.str()),
                payer: t.opt(t.str({ description: "Who pays; the account is used only when this is the caller" })),
                spaceKey: t.opt(t.bool()),
              },
              { description: "The account the caller pays with" },
            ),
          ),
        },
        out: {
          kept: t.bool(),
          why: t.opt(t.enm("off", "forgotten", "nothing", "duplicate", "later")),
          lesson: t.opt(factRow),
        },
        emits: ["memory.fact_proposed", "memory.fact_accepted", "memory.learned"],
        idem: "natural",
        risk: "low",
        errors: ["permission.no_grant"],
      },
    ),
];
