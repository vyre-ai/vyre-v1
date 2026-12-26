// The Chats sidebar's team rows (owner D21, D23, D24): the While you were away row at the very top only after an absence, Team now folded until opened, a steady dot on people.
import test from "node:test";
import assert from "node:assert/strict";
import { readPulse } from "./pulse.ts";
const team = {
  people: [{ id: "usr_bea", name: "Bea Baker", state: "online" as const }],
  agents: [{ id: "agt_intake", name: "Intake", line: "in #sales for Omar Reyes, on the Space", threadId: "thr_1" }],
};

test("one read of the pulse: the digest, presence and Now; a read that fails keeps what was there", async () => {
  const answers: Record<string, unknown> = {
    "home.digest": {
      digest: {
        id: "dgs_1",
        person: "usr_ada",
        periodStart: 1,
        periodEnd: 2,
        headline: ["2 things happened while you were away."],
        items: [
          { kind: "notice", title: "Eve Evans joined", line: "Joined the Space." },
          { kind: "notice", title: "x", line: "y" },
        ],
        builtBy: "vyre",
      },
    },
    "devices.presence": {
      people: [
        { personId: "usr_bea", state: "online" },
        { personId: "usr_ada", state: "online" },
      ],
    },
    "engine.now": {
      working: [
        {
          agentId: "agt_intake",
          forPerson: "usr_omar",
          where: "space",
          since: 1,
          threadId: "thr_1",
          title: "sales",
          channelId: "chn_1",
        },
      ],
    },
  };
  let down = false;
  const src = {
    call: async (cap: string) => {
      if (down && cap === "devices.presence") throw new Error("down");
      return answers[cap];
    },
    personal: false,
    me: "usr_ada",
    personName: (id: string) => (id === "usr_bea" ? "Bea Baker" : "Omar Reyes"),
    agentName: () => "Intake",
  };
  const first = await readPulse(src, { digest: null, team: null, presence: new Map() });
  assert.equal(first.digest?.items.length, 2);
  assert.deepEqual(
    [...first.presence],
    [
      ["usr_bea", "online"],
      ["usr_ada", "online"],
    ],
  );
  assert.deepEqual(
    first.team?.people.map((p) => p.id),
    ["usr_bea"],
    "you are left out of Now",
  );
  assert.equal(first.team?.agents[0]?.line, "in #sales for Omar Reyes", 'the narrow sidebar leaves out "on the Space"');
  down = true;
  const second = await readPulse(src, first);
  assert.deepEqual([...second.presence], [...first.presence], "a missed poll does not clear the dots");
  const personal = await readPulse({ ...src, personal: true }, first);
  assert.equal(personal.team, null);
});
