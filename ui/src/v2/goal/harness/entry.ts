// The harness page's entry: mounts the goal surface on the sample provider. The hash is "<view>,<start tokens>,<light|dark>", as in the prototype's test page.
import { createTestClock } from "../../clock.ts";
import { createSampleProvider } from "../../provider/sample.ts";
import { mount } from "../index.ts";
import type { GoalSnap } from "../queries.ts";
import { makeSample } from "../sample.ts";

const t = decodeURIComponent(location.hash.slice(1)).split(",").filter(Boolean);
const view = t.includes("tile") ? "tile" : t.includes("plan") ? "plan" : "goal";
const theme = t.includes("dark") ? "dark" : "light";
document.body.className = view + (t.includes("narrow") ? " narrow" : "");
const host = document.getElementById("host")!;
const set = makeSample();
const snap = set["goal.snap"] as () => GoalSnap;
const open = ["Move the site to the new host", "Check every form", "Tell the clients"].map((thread, i) => ({
  who: ["sage", "otto", "rook"][i]!,
  thread,
  line: "Left open",
  state: "resting" as const,
  left: true,
  chat: { id: `thr_${i}`, title: thread },
}));
if (t.includes("missed"))
  set["goal.snap"] = () => ({
    ...snap(),
    sentence: "Launch the new site by 20 December",
    n: 7,
    got: 2,
    unit: "conditions met",
    pace: "",
    ended: "Missed on 20 December",
    now: open,
    funnel: [],
    waiting: [],
    needs: [],
    automated: undefined,
    objectives: [{ bold: "2 of 7 conditions met", rest: ".", after: "" }],
  });
if (t.includes("many")) set["goal.snap"] = () => ({ ...snap(), n: 300, got: 120, unit: "registrations" });
const data = createSampleProvider(set);
const clock = createTestClock();
mount(host, {
  now: clock.now,
  later: clock.later,
  view,
  id: "calls",
  theme,
  start: t,
  data,
  onAction: (a) => console.log("action", JSON.stringify(a)),
  onOpen: (o) => console.log("open", JSON.stringify(o)),
});
