// Sample answers for the harness: the shape live.ts gives, with made-up work. The product never draws from this.
import type { SampleSet } from "../provider/types.ts";
import type { Ask } from "../shell/types.ts";
import type { Row } from "./queries.ts";

const NOW = Date.UTC(2026, 11, 17, 9);
const DAY = 86_400_000;
const row = (n: number, over: Partial<Row>): Row => ({ id: `tsk_${n}`, kind: "work", title: "", state: "todo", blocked: false, who: "usr_you", by: "usr_you", createdAt: NOW - n * DAY, updatedAt: NOW - n * DAY, yourTurn: false, ...over });

const open = (): Row[] => [
  row(1, { title: "Send the yearly price to Harbour Law", due: NOW - 2 * DAY, by: "agt_mira", yourTurn: true }),
  row(2, { title: "Which of the two logos should go on the website?", kind: "answer", by: "agt_scout", yourTurn: true }),
  row(3, { title: "Read the new contract", state: "doing", due: NOW + DAY }),
  row(4, { title: "Book the room for January" }),
  row(5, { title: "Write the first draft of the newsletter", state: "doing", who: "agt_mira", due: NOW + 5 * DAY }),
  row(10, { title: "Order 500 brochures", kind: "approve", by: "agt_mira", yourTurn: true }),
  row(6, { title: "Find three printers near the office", state: "in_review", who: "agt_scout" }),
];
const finished = (): Row[] => [row(7, { title: "Order new chairs", state: "done" }), row(8, { title: "List last year's clients", state: "done", who: "agt_mira" }), row(9, { title: "Call the old supplier", state: "canceled" })];

let rows = [...open(), ...finished()];
const isDone = (r: Row): boolean => r.state === "done" || r.state === "canceled";
const read = (mine: boolean) => (i: unknown): Row[] => rows.filter((r) => (r.who === "usr_you") === mine && isDone(r) === ((i as { done?: boolean } | null)?.done === true));
const set = (state: string) => (i: unknown): { state: string } => {
  rows = rows.map((r) => (r.id === (i as { id: string }).id ? { ...r, state, updatedAt: NOW } : r));
  return { state };
};
const asks = (): Ask[] =>
  rows.filter((r) => r.yourTurn && !isDone(r)).map((r): Ask => {
    const base = { id: r.id, project: "", text: r.title, kind: r.kind, by: r.by };
    if (r.kind === "answer") return { ...base, action: "Open", readIn: { threadId: "thr_1" } };
    if (r.kind === "work") return { ...base, action: "Done", yes: { key: "complete", label: "Done" } };
    return { ...base, action: "Approve" };
  });
const answered = (state: string) => (i: unknown): unknown => set(state)({ id: (i as { ask: string }).ask });
export const sample: SampleSet = {
  "session.me": { id: "usr_you", name: "Jordan Lee" },
  "session.principals": [{ id: "usr_you", name: "Jordan Lee", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }, { id: "agt_scout", name: "Scout", kind: "agent" }],
  "tasks.mine": read(true),
  "tasks.given": read(false),
  "tasks.place": (i) => ((i as { id: string }).id === "tsk_other" ? { title: "Order the new signs", text: "Two for the front door.", open: null } : (i as { id: string }).id === "tsk_4" ? { text: "For eight people, with a screen.", open: null } : { text: "", open: { kind: "chat", id: "thr_1" } }),
  "tasks.asks": asks,
  "tasks.yes": answered("done"),
  "tasks.no": answered("canceled"),
  "tasks.accept": answered("done"),
  "tasks.back": answered("doing"),
  "tasks.finish": set("done"),
  "tasks.reopen": set("todo"),
};
