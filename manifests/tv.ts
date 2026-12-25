// tv (lane L3): the slides of the company's TV. A slide is data, never code: what it shows, how, for which time. Every figure comes from the numbers engine (DESIGN-AGENTS-2.0 part 21).
// DECISION: only a person who manages the Space changes the slides, by their own press. Members read them; guests do not.
// DECISION: a figure is worked out as whoever asks, through numbers.value, so a slide never shows more than the asker may count.
// DECISION: a slide is not a kernel resource. Every capability binds to the Space at level member and the handlers decide. An agent changes slides for who asked it; letting a new screen in is the person's own press.
import { type CapOpts, defineManifest, ev, read, t, write } from "../packages/contracts/src/index.ts";

const M = { level: "member" } as const;
const day = t.str({ minLength: 10, maxLength: 10, description: "A day, YYYY-MM-DD", examples: ["2026-12-31"] });
const fields = {
  kind: t.enm("number", "text", "clock", "countdown"),
  number: t.opt(t.str({ minLength: 1, maxLength: 60, description: "number: which number", examples: ["booked call"] })),
  period: t.opt(t.enm("today", "week", "month", "quarter", "year")),
  as: t.opt(t.enm("number", "bar", "places")),
  goal: t.opt(t.num({ minimum: 1 })),
  by: t.opt(day),
  title: t.opt(t.str({ maxLength: 60 })),
  text: t.opt(t.str({ maxLength: 200, description: "text: the words; countdown: what it counts to" })),
  date: t.opt(day),
  colour: t.opt(
    t.enm("coral", "tangerine", "honey", "peach", "moss", "lagoon", "sky", "rose", "cocoa", "berry", "stone"),
  ),
  seconds: t.opt(t.int({ minimum: 5, maximum: 600 })),
};
const slide = t.obj(fields);
const figure = t.obj({
  known: t.bool(),
  value: t.opt(t.num()),
  currency: t.opt(t.str()),
  was: t.opt(t.num()),
  wasName: t.opt(t.str({ description: "What the figure is compared with, such as November" })),
  periodName: t.opt(t.str()),
  ask: t.opt(t.str()),
  why: t.opt(t.str()),
  keeper: t.opt(t.str({ description: "Who keeps this number, drawn beside it" })),
});
const shown = t.obj({ id: t.str(), ...fields, figure: t.opt(figure) });
const gone: Pick<CapOpts, "errors"> = { errors: ["validation.not_found", "permission.no_grant"] };

export default defineManifest({
  id: "tv",
  title: "TV",
  owner: "L3",
  events: [
    ev("tv.changed", "The slides of the TV changed", { p: { id: t.str() }, subject: ["entity", "/id"] }),
    ev("tv.paired", "A TV was let in", { p: { id: t.str() }, subject: ["entity", "/id"] }),
    ev("tv.stopped", "A TV was stopped", { p: { id: t.str() }, subject: ["entity", "/id"] }),
  ],
  capabilities: [
    read("tv.show", "The TV's slides in order, each with its figure as it is now", {
      ...M,
      out: { slides: t.arr(shown), today: day, canChange: t.bool(), place: t.opt(t.str({ description: "The company's name, for the top of the screen" })), screens: t.opt(t.arr(t.str(), { description: "The TVs let in, for whoever manages the company" })) },
      errors: ["permission.no_grant"],
    }),
    write("tv.add", "Add a slide to the TV", {
      ...M,
      gate: { act: "authority", scope: "public", when: "gate.tv_slide_shown(input)" },
      in: { slide },
      out: { id: t.str() },
      emits: ["tv.changed"],
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
    write("tv.change", "Replace one slide", {
      ...M,
      gate: { act: "authority", scope: "public", when: "gate.tv_slide_shown(input)" },
      in: { id: t.str(), slide },
      out: { ok: t.bool() },
      emits: ["tv.changed"],
      errors: ["validation.precondition_failed", "validation.not_found", "permission.no_grant"],
    }),
    write("tv.move", "Put a slide in another place", {
      ...M,
      gate: { act: "authority", scope: "public", when: "gate.after_outside(input)" },
      in: { id: t.str(), to: t.int({ minimum: 0 }) },
      out: { ok: t.bool() },
      emits: ["tv.changed"],
      ...gone,
    }),
    write("tv.remove", "Take a slide off the TV", {
      ...M,
      gate: { act: "authority", scope: "public", when: "gate.after_outside(input)" },
      in: { id: t.str() },
      out: { ok: t.bool() },
      emits: ["tv.changed"],
      ...gone,
    }),
    write("tv.code", "Host only: a TV with no sign-in asks for a code to show and a key of its own", {
      ...M,
      in: { from: t.opt(t.str({ maxLength: 64 })) },
      out: { code: t.str(), secret: t.str() },
      errors: ["permission.no_grant"],
    }),
    read("tv.screen", "Host only: whether the TV with this key is waiting, on or off", {
      ...M,
      in: { secret: t.str({ maxLength: 100 }) },
      out: { state: t.enm("waiting", "on", "off"), by: t.opt(t.str()), as: t.opt(t.str()) },
      errors: ["permission.no_grant"],
    }),
    write("tv.pair", "Let in the TV that shows this code", {
      ...M,
      in: { code: t.str({ minLength: 1, maxLength: 20 }) },
      out: { id: t.str() },
      emits: ["tv.changed", "tv.paired"],
      ...gone,
    }),
    read("tv.screens", "The TVs that are on", {
      ...M,
      out: { screens: t.arr(t.obj({ id: t.str(), since: t.ts() })) },
      errors: ["permission.no_grant"],
    }),
    write("tv.stop", "Stop: this TV goes dark and needs a new code", {
      ...M,
      gate: { act: "authority", scope: "public", when: "gate.after_outside(input)" },
      in: { id: t.str() },
      out: { ok: t.bool() },
      emits: ["tv.changed", "tv.stopped"],
      ...gone,
    }),
  ],
});
