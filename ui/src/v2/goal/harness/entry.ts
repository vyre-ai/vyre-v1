// The harness page's entry: mounts the goal surface on the sample provider. The hash is "<view>,<start tokens>,<light|dark>", as in the prototype's test page.
import { createTestClock } from "../../clock.ts";
import { createSampleProvider } from "../../provider/sample.ts";
import { mount } from "../index.ts";
import type { Activity, ActivityRow, GoalSnap } from "../queries.ts";
import { makeSample } from "../sample.ts";

/** Draws the view into the host and gives the class the page needs for it. */
export function show(host: HTMLElement, hash: string): string {
  const t = hash.split(",").filter(Boolean);
  const view = t.includes("tile") ? "tile" : t.includes("plan") ? "plan" : "goal";
  const theme = t.includes("dark") ? "dark" : "light";
  const set = makeSample();
  const snap = set["goal.snap"] as () => GoalSnap;
  const open = ["Move the site to the new host", "Check every form", "Tell the clients"].map((thread, i) => ({ who: ["sage", "otto", "rook"][i]!, thread, line: "Left open", state: "resting" as const, left: true, chat: { id: `thr_${i}`, title: thread } }));
  if (t.includes("missed")) {
    const nov = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 10, day, hour, minute);
    const row = (at: number, kind: string, text: string, by = "svc_goals"): ActivityRow => ({ at, kind, text, by, ...(/\{(who|at):/.test(text) ? { tpl: text } : {}) });
    const check = (day: number): ActivityRow => row(nov(day, 8), "checkin", `Check-in: 0 of 7. No progress for ${day - 3} check-ins.`);
    set["goal.activity"] = (): Activity => ({
      zone: "UTC", lead: "mira", helpers: [], unit: "conditions met", target: 7, tasks: {}, names: {}, more: false,
      rows: [
        row(nov(12, 9), "edit", "{who:usr_jordan} changed the deadline.", "usr_jordan"),
        row(nov(11, 8, 3), "report", "The launch did not happen. I waited for the host's access for eight days and asked once. The pages are written and checked, the forms are not connected, and the clients were not told.", "mira"),
        row(nov(11, 8, 1), "retro", "{who:mira} wrote the retrospective: It failed in one place. The host never received a message from me. Everything after that waited for an answer that could not come, and nobody was asked a second time until the deadline had passed.", "mira"),
        row(nov(11, 4, 16), "ended", "Deadline missed. 0 of 7 conditions met. 0 of 6 tasks done."),
        row(nov(10, 8, 5), "wake", "{who:mira} could not check in: the computer it works on was gone. Trying again in 5 minutes."), check(10),
        row(nov(9, 8, 5), "wake", "{who:mira} was asked to check in and did not. Asking once more."), check(9),
        row(nov(8, 12), "status", "Moved from Stuck to Active."), row(nov(8, 11), "status", "Moved from Active to Stuck: host_lost."),
        check(8), check(7), check(6), check(5), check(4),
        row(nov(3, 9), "status", "Moved from Active to Stuck: waiting for access to the host."),
        row(nov(2, 10, 20), "started", `{who:usr_jordan} started the goal. Due {at:${nov(11, 4, 15)}}.`, "usr_jordan"),
      ],
    });
    set["goal.snap"] = () => ({ ...snap(), sentence: "Launch the new site by 11 November", n: 7, got: 0, unit: "conditions met", pace: "", ended: "Missed on 11 November. Its date is now 20 November, but it is not running", now: open, funnel: [], waiting: [], needs: [], automated: undefined,
      objectives: [{ bold: "0 of 7 conditions met", rest: ".", after: "" }] });
  }
  if (t.includes("many")) set["goal.snap"] = () => ({ ...snap(), n: 300, got: 120, unit: "registrations" });
  const data = createSampleProvider(set);
  const clock = createTestClock();
  mount(host, { now: clock.now, later: clock.later, view, id: "calls", theme, start: t, data, onAction: (a) => console.log("action", JSON.stringify(a)), onOpen: (o) => console.log("open", JSON.stringify(o)) });
  return view + (t.includes("narrow") ? " narrow" : "");
}

if (typeof document !== "undefined") document.body.className = show(document.getElementById("host")!, decodeURIComponent(location.hash.slice(1)));
