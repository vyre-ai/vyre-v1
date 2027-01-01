// The sample set for the Automations list: the harness and the tests. Never used on a live Space.
import type { SampleSet } from "../provider/types.ts";
import type { Auto, Keeper } from "./queries.ts";

const T = Date.UTC(2026, 11, 17, 9, 0, 0);
const H = 60 * 60 * 1000;
const keeper = (id: string, name: string, o: Partial<Keeper> = {}): Keeper => ({ id, name, face: `f.${id}`, assistant: false, ownerId: "usr_jordan", ...o });
const auto = (id: string, keeperId: string | undefined, does: string, when: string, o: Partial<Auto> = {}): Auto => ({
  id,
  name: does,
  ownerId: "usr_jordan",
  status: "on",
  when,
  does,
  usesAi: false,
  next: [],
  ...(o.status === "draft" || o.name === "never" ? {} : { last: "succeeded" }),
  ...(keeperId !== undefined ? { keeper: keeperId } : {}),
  ...o,
});

/* a Space that has been at it a while: long enough that the list is searched, not read */
const OTTO = ["Read each reply and draft an answer", "Check yesterday\u2019s ad spend", "Sort what comes in from the site", "Tell the team about a booked call", "File signed quotes", "Chase unpaid invoices", "Write the Friday summary", "Back up the price list", "Welcome a new customer", "Close quiet tickets", "Count the week\u2019s leads", "Renew the calendar holds", "Post the opening hours", "Tidy duplicate contacts", "Remind about reviews", "Share the meeting notes", "Watch the domain expiry"].map((does, n) => auto(`b${n}`, "otto", does, "When it happens"));

export const sample: SampleSet = {
  "session.principals": [{ id: "usr_jordan", name: "Jordan" }, { id: "usr_priya", name: "Priya" }],
  "autos.assistant": { id: "vy", name: "Vy" },
  "autos.main": { threadId: "t_vy" },
  "autos.say": { ok: true },
  "autos.suggestion": { itemId: "it_stripe", appName: "Stripe", text: "Set up Stripe for Automations? Your agent will be allowed to build connectors." },
  "autos.suggestion.opening": { text: "Add Stripe to Automations." },
  "autos.suggestion.yes": { ok: true },
  "autos.suggestion.no": { ok: true },
  "session.me": { id: "usr_jordan", name: "Jordan" },
  "autos.one": { canEdit: true, kind: "space", ownerId: "usr_jordan" },
  "autos.rename": { ok: true },
  "autos.copy": { ok: true },
  "autos.setEnabled": { ok: true },
  "autos.runNow": { ok: true },
  "autos.delete": { ok: true },
  "autos.keepers": { keepers: [keeper("mira", "Mira"), keeper("sage", "Sage"), keeper("otto", "Otto"), keeper("vy", "Vy", { assistant: true })] },
  "autos.list": {
    total: 26,
    rows: [
      auto("a1", "mira", "Send the daily report", "Every day at 5 pm", { next: [T + 8 * H] }),
      auto("a2", "mira", "Ask the AI and draft an email", "When an email arrives", { usesAi: true }),
      auto("a3", "mira", "Remind the person who has not answered", "Every weekday at 9 am", { last: "failed", next: [T + 24 * H - 60_000] }),
      auto("a4", "mira", "Add a lead", "When a form is submitted"),
      auto("a5", "mira", "Check the inboxes", "Every night at 2 am", { next: [T + 17 * H] }),
      auto("a6", "sage", "Time the home page", "Every day at 6 am", { status: "paused" }),
      auto("a9", undefined, "Create a task", "When a form is submitted", { ownerId: "usr_priya", name: "Priya\u2019s follow-up" }),
      auto("a7", undefined, "Create a task", "When someone presses its button"),
      auto("a8", undefined, "", "When someone runs it by hand", { name: "Blank one", status: "draft" }),
      ...OTTO,
    ],
  },
};
