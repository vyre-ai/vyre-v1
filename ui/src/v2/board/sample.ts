// Sample boards: one with a drawing, one whose drawing breaks, one with no drawing yet and one with nothing in it.
import type { SampleSet } from "../provider/types.ts";
import type { BoardFacts } from "../view/board-read.ts";

const facts: BoardFacts = {
  project: "Brooks onboarding",
  goal: { title: "Go live by 14 January", line: "3 of 10 steps done.", got: 3, of: 10, unit: "steps", endsOn: "14 Jan", state: "active" },
  working: [
    { who: "Mira", on: "Client portal", line: "Setting up the first login" },
    { who: "Otto", on: "Invoices", line: "Checking the December numbers" },
  ],
  waiting: [{ what: "Say yes to the welcome mail", who: "Adam" }],
  threads: [],
  tasks: [
    { title: "Import the contacts", state: "Mira is working on it", who: "Mira" },
    { title: "Write the welcome mail", state: "Done", who: "Otto" },
  ],
  posts: [],
};
const none: BoardFacts = { project: "New idea", goal: null, working: [], waiting: [], threads: [], tasks: [], posts: [] };

const good = `const draw = (f) => h("div", null,
  h("h1", null, f.project + ": " + f.working.length + " at work"),
  f.goal && h("p", { style: { color: "var(--ink)", margin: "4px 0 16px" } }, f.goal.line),
  f.goal && h("svg", { viewBox: "0 0 100 4", role: "img", "aria-label": f.goal.line },
    h("rect", { width: 100, height: 4, rx: 2, fill: "var(--track)" }),
    h("rect", { width: Math.round(100 * f.goal.got / f.goal.of), height: 4, rx: 2, fill: "var(--ink)" })),
  h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginTop: 20 } },
    f.working.map((w) => h("div", { style: { border: "1px solid var(--line)", borderRadius: 12, padding: 14 } }, h("b", null, w.who), h("p", null, w.on), h("small", null, w.line)))));`;
const bad = `const draw = (f) => { throw new Error("secret words " + f.project); };`;

const idOf = (i: unknown): string => (i as { projectId: string }).projectId;
/** A test sets these to change the board while it is open. */
interface Now {
  version?: number;
  gone?: boolean;
  /** the program to run, instead of a sample */
  program?: string;
}
const now = (): Now => (globalThis as { __board?: Now }).__board ?? {};

export const sample: SampleSet = {
  "board.now": (i: unknown) => (now().gone ? null : idOf(i) === "plain" || idOf(i) === "empty" ? {} : { version: now().version ?? 1, program: now().program ?? (idOf(i) === "broken" && (now().version ?? 1) === 1 ? bad : good) }),
  "board.facts": (i: unknown) => (now().gone ? null : idOf(i) === "empty" ? none : facts),
  "board.broke": true,
  "board.poke": true,
};
