// dashboard (lane L3): the layout of the company's Dashboard page: which numbers are on it, where they sit and how they are joined. It never works a number out.
// DECISION: a person's draft is theirs alone. Saving, discarding and publishing are theirs, by their own press or through their agent at their asking; only who manages the Space publishes.
// DECISION: a page is not a kernel resource. Every capability binds to the Space at level member and the handlers decide whose draft is read and who publishes.
import { defineManifest, ev, read, t, write } from "../packages/contracts/src/index.ts";

const M = { level: "member" } as const;
const itemName = t.str({ minLength: 1, maxLength: 60, examples: ["Booked call"] });
const percent = t.num({ minimum: 0, maximum: 100 });
const page = t.obj({
  items: t.arr(t.obj({ name: itemName, x: percent, y: percent, size: t.int({ minimum: 28, maximum: 84 }) }), {
    maxItems: 60,
  }),
  links: t.arr(t.obj({ from: itemName, to: itemName, verb: t.str({ maxLength: 40, examples: ["brings"] }) }), {
    maxItems: 120,
  }),
  places: t.opt(
    t.arr(t.obj({ list: t.str({ minLength: 1, maxLength: 80, examples: ["customer"] }), x: percent, y: percent }), {
      maxItems: 100,
      description: "Where each thing sits on the map of the business",
    }),
  ),
});

export default defineManifest({
  id: "dashboard",
  title: "Dashboard",
  owner: "L3",
  events: [
    ev("dashboard.published", "The company's Dashboard page changed", {
      p: { page: t.str(), version: t.int() },
      subject: ["entity", "/page"],
    }),
  ],
  capabilities: [
    read("dashboard.get", "The Dashboard page you see: your own draft if you have one, else the company's", {
      ...M,
      out: { page: t.opt(page), mine: t.bool(), draftAt: t.opt(t.ts()), canPublish: t.bool(), zone: t.str(), answered: t.opt(t.arr(t.str(), { description: "Connected apps you already answered about on the map" })) },
    }),
    write("dashboard.save", "Keep your own draft of the Dashboard page; nobody else sees it", {
      ...M,
      in: { page },
      gate: { act: "authority", scope: "data", when: "gate.persons_draft(input)" },
      out: { ok: t.bool(), draftAt: t.ts() },
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
    write("dashboard.discard", "Drop your own draft of the Dashboard page", {
      ...M,
      gate: { act: "authority", scope: "data", when: "gate.persons_draft(input)" },
      out: { ok: t.bool() },
      errors: ["permission.no_grant"],
    }),
    write("dashboard.answer", "Note that you have answered about a connected app on the map, so it is not asked again", {
      ...M,
      in: { connectionId: t.str({ minLength: 1, maxLength: 80 }) },
      gate: { act: "authority", scope: "data", when: "gate.persons_draft(input)" },
      out: { ok: t.bool() },
      errors: ["permission.no_grant"],
      // a person's own "not this one": an agent is never offered it
      agent: false,
    }),
    write("dashboard.publish", "Make your draft everyone's Dashboard page; only for who manages the Space", {
      ...M,
      // no `when`: an agent asks every time, so words it put in a draft in one chat never go out unasked from another
      gate: { act: "authority", scope: "public", when: "gate.by_actor(input)" },
      in: { draftAt: t.opt({ ...t.ts(), description: "An agent sends the draftAt it last got from dashboard.get or dashboard.save" }) },
      out: { ok: t.bool() },
      emits: ["dashboard.published"],
      audit: "always",
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
  ],
});
