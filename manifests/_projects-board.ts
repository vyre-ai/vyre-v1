// The live board of a project, declared here and spread into the projects manifest.
import { ev, read, t, write } from "../packages/contracts/src/index.ts";
import type { CapabilityDef, EventDef } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const boardBroke = t.enm("error", "slow", "big", "bad");

export const boardCapabilities: CapabilityDef[] = [
    write(
      "projects.board.set",
      "Set the board everybody on the project sees (null: remove). Lead or manager only. Read projects.board.get first: how says what to write",
      {
        in: { projectId: id.project, program: t.nullable(t.str()) },
        out: { version: t.opt(t.int({ minimum: 1 })) },
        on: ["project", "/projectId"],
        emits: ["project.board_set"],
        idem: "natural",
        tool: "records",
        errors: ["validation.bad_input", "validation.too_large"],
      },
    ),
    read("projects.board.get", "The project's live board. how: what a program is. broke: why it failed", {
      in: { projectId: id.project },
      out: {
        how: t.str(),
        board: t.opt(t.obj({ version: t.int({ minimum: 1 }), program: t.str(), by: t.str(), at: t.ts(), broke: t.opt(boardBroke) })),
      },
      on: ["project", "/projectId"],
      tool: "records",
    }),
    write("projects.board.broke", "The live board could not be shown to the person looking; its lead is told once for each version", {
      in: { projectId: id.project, version: t.int({ minimum: 1 }), why: boardBroke },
      out: { told: t.bool() },
      on: ["project", "/projectId"],
      level: "view",
      idem: "natural",
      errors: [],
    }),
];

export const boardEvents: EventDef[] = [
    ev("project.board_set", "The project's live board has a new drawing, or was taken off", {
      p: { projectId: id.project, version: t.int({ minimum: 1 }), shown: t.bool(), by: t.str() },
      subject: ["project", "/projectId"],
    }),
];
