// dashboard (lane L3): the layout of the company's Dashboard page: which numbers are on it, where they sit and how they are joined. It never works a number out.
// DECISION: a person's draft is theirs alone. Saving, discarding and publishing are a person's own press, and only who manages the Space publishes.
// DECISION: a page is not a kernel resource. Every capability binds to the Space at level member and the handlers decide whose draft is read and who publishes.
// DECISION: no agent tool.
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
      out: { page: t.opt(page), mine: t.bool(), canPublish: t.bool(), zone: t.str() },
    }),
    write("dashboard.save", "Keep your own draft of the Dashboard page; nobody else sees it", {
      ...M,
      in: { page },
      out: { ok: t.bool() },
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
    write("dashboard.discard", "Drop your own draft of the Dashboard page", {
      ...M,
      out: { ok: t.bool() },
      errors: ["permission.no_grant"],
    }),
    write("dashboard.publish", "A person who manages the Space makes their draft everyone's Dashboard page", {
      ...M,
      out: { ok: t.bool() },
      emits: ["dashboard.published"],
      audit: "always",
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
  ],
});
