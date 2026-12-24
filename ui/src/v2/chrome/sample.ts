// The prototype's sample for the side panel and the capsule (prototypes/next-chrome): Demo calls with Mira, Version 3 held for a send. Answers every query and action; goal.snap is the goal surface's own sample.
import type { SampleSet } from "../provider/types.ts";
import { makeSample as goalSample } from "../goal/sample.ts";
import type { Capsule, Held, Msg, Side, Thread } from "./queries.ts";

const names = { mira: "Mira", otto: "Otto", sage: "Sage", rook: "Rook" };
const THREADS: Thread[] = [
  { id: "v3", name: "Send version 3", status: "needs", state: "Waiting for your OK", question: "Send version 3 to 120 dental clinics?", faces: ["mira", "otto"], moved: "2 min" },
  { id: "list", name: "Find clinics", status: "active", state: "Sage is checking 94 new emails", faces: ["sage"], moved: "now" },
  { id: "replies", name: "Replies", status: "active", state: "Otto answered 4 today", faces: ["otto"], moved: "1 h" },
  { id: "inboxes", name: "Set up the inboxes", status: "done", state: "Done Tuesday", faces: ["rook"], moved: "Tue" },
];
const m = (id: string, by: string, at: string, text: string): Msg => ({ id, by, at, text });
const MESSAGES: Msg[] = [
  m("m1", "you", "Thu 11 Dec", "Write version 3 with the shorter subject line and pricing in the second email."),
  m("m2", "mira", "Thu 11 Dec", "Done. Version 3 has three emails and the subject “Fewer no-shows at {clinic}”. I checked it against the 3 calls that booked from version 2."),
  m("m3", "you", "Today", "Where are we with this campaign?"),
  m("m4", "mira", "Today", "Version 3 is ready for 120 dental clinics. It has three emails and sends Monday to Friday, 9:00 to 17:00. 3 of 10 calls are booked. Sending costs about $3, and I need you to say go."),
];
const HELD: Held = { id: "h1", title: "Send version 3 to 120 dental clinics?", cost: "About $3", rule: "A send always waits for you.", kind: "send", count: 120, taskId: "tsk_1", holdId: "hld_1", digest: "dg_1" };

export function makeSample(): SampleSet {
  const goal = goalSample();
  const st = { agents: false, held: true, mode: "idle" as Capsule["mode"], threads: [...THREADS], messages: [...MESSAGES], extra: 0 };
  const side = (): Side => ({
    project: { id: "calls", name: "Demo calls" }, lead: "mira", faces: ["mira", "otto"], space: "Northwind", thread: { id: "v3", name: "Send version 3" }, names, goalId: "calls",
    messages: st.messages, held: st.held ? [HELD] : [], live: st.mode === "working" ? "Mira is on it." : null,
  });
  return {
    "chrome.side": () => side(),
    "chrome.threads": () => st.threads,
    "chrome.agents": () => ({ open: st.agents }),
    "chrome.agents.open": () => ((st.agents = true), { open: true }),
    "chrome.agents.close": () => ((st.agents = false), { open: false }),
    "chrome.capsule": (): Capsule => ({ project: { id: "calls", name: "Demo calls" }, lead: "mira", leadName: "Mira", mode: st.mode, line: st.mode === "working" ? "Mira is on it." : st.mode === "stopped" ? "Mira is paused." : "Mira answers." }),
    "goal.snap": goal["goal.snap"],
    "chrome.send": (i: unknown) => {
      const a = i as { text: string };
      st.messages = [...st.messages, m(`m${5 + st.extra++}`, "you", "Now", a.text), m(`m${5 + st.extra++}`, "mira", "Now", "On it. I will answer here and note what I do on the page.")];
      return { ok: true };
    },
    "chrome.approve": () => {
      st.held = false;
      st.messages = [...st.messages, m(`m${5 + st.extra++}`, "mira", "Now", "Sent to 120 clinics from 8 inboxes, mornings only, over 3 days.")];
      st.threads = st.threads.map((t) => {
        if (t.id !== "v3") return t;
        const { question: _asked, ...rest } = t;
        return { ...rest, status: "active" as const, state: "Mira is sending" };
      });
      return { ok: true };
    },
    "chrome.hold": () => {
      st.held = false;
      st.messages = [...st.messages, m(`m${5 + st.extra++}`, "mira", "Now", "Held. Nothing was sent.")];
      return { ok: true };
    },
    "chrome.stop": (i: unknown) => {
      st.mode = (i as { resume?: boolean } | undefined)?.resume ? "idle" : "stopped";
      return { ok: true };
    },
    "chrome.thread.new": () => ({ thread: "new" }),
  };
}

export const sample: SampleSet = makeSample();
