// The sample set for the Share window: the harness and the tests. Never used on a live Space.
import type { SampleSet } from "../provider/types.ts";

interface Grant {
  id: string;
  subject: { kind: string; id: string };
  level: string;
}
const made = new Map<string, Grant[]>();
let n = 0;
const of = (i: unknown): string => (i as { resource: { id: string } }).resource.id;
const refuse = (): void => {
  if ((globalThis as { __refuseShare?: boolean }).__refuseShare) throw new Error("Only the owner can share this.");
};

export const sample: SampleSet = {
  "share.of": (i) => ({
    shares: [{ grant: { id: "g_own", subject: { kind: "person", id: "usr_alex" }, level: "manage" }, through: "owner" }, ...(made.get(of(i)) ?? []).map((grant) => ({ grant, through: "direct" }))],
    can: { share: !(globalThis as { __noShare?: boolean }).__noShare },
  }),
  "share.people": {
    principals: [
      { id: "usr_alex", kind: "person", name: "Alex Kim" },
      { id: "usr_maya", kind: "person", name: "Maya Chen" },
      { id: "usr_lena", kind: "person", name: "Lena Ortiz" },
      { id: "agt_docs", kind: "agent", name: "Docs" },
    ],
  },
  "share.me": { principal: { kind: "person", id: "usr_alex" }, name: "Alex Kim" },
  "share.space": "Northwind",
  "share.add": (i) => {
    refuse();
    const { subject, level } = i as { subject: Grant["subject"]; level: string };
    const list = made.get(of(i)) ?? [];
    made.set(of(i), [...list.filter((g) => g.subject.id !== subject.id), { id: `g_${++n}`, subject, level }]);
    return {};
  },
  "share.remove": (i) => {
    refuse();
    const { grantId } = i as { grantId: string };
    for (const [id, list] of made) made.set(id, list.filter((g) => g.id !== grantId));
    return { revoked: 1 };
  },
};
