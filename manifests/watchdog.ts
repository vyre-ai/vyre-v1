// watchdog: the rules people give it in plain words, checked by code (design part 5).
// DECISION: a rule that code cannot check is refused with what can be checked, never saved: a saved rule nobody checks looks like protection and is none.
// DECISION: only a person at their own screen adds or removes a rule, so an agent cannot lift the rule that watches it.
// DECISION: a rule reads with the access of the person who wrote it, asked again at every look; a rule for the whole Space is an admin's.
// DECISION: it only tells the writer. It has no call that approves, spends, sends outside, deletes other people's things or changes access.
import { create, defineManifest, ev, read, write, t } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const M = { level: "member" } as const;
const ruleId = t.id("wdr");
const where = { projectId: t.opt(id.project), threadId: t.opt(id.thread) };
const rule = t.obj({
  ruleId,
  scope: t.enm("space", "project", "thread"),
  ...where,
  text: t.str({ description: "The rule as the person wrote it" }),
  checks: t.str({ description: "What Vyre checks for it, in words", examples: ["Spending in this project is more than $300 in one day"] }),
  by: id.user,
  state: t.enm("new", "ok", "broken", "unreadable"),
  createdAt: t.ts(),
});
const ids = { ruleId, projectId: t.opt(id.project) };

export default defineManifest({
  id: "watchdog",
  title: "Watchdog",
  owner: "L2",

  events: [
    ev("watchdog.rule_added", "Someone gave the Watchdog a rule", { p: ids, subject: ["entity", "/ruleId"] }),
    ev("watchdog.rule_removed", "Someone took a rule away from the Watchdog", { p: ids, subject: ["entity", "/ruleId"] }),
  ],

  capabilities: [
    create("watchdog.rules.add", "Give the Watchdog a rule in plain words, for a project, one chat, or the whole Space when neither is named", {
      ...M,
      in: { text: t.str({ minLength: 1, maxLength: 300, examples: ["Tell me if spending passes $300 in a day"] }), ...where },
      out: { rule },
      agent: false,
      emits: ["watchdog.rule_added"],
      errors: ["validation.not_found", "validation.bad_input", "validation.precondition_failed", "permission.no_grant"],
    }),
    read("watchdog.rules.list", "The rules that hold here, with those of the wider places you may see", {
      ...M,
      in: where,
      out: { rules: t.arr(rule) },
      errors: ["validation.not_found", "validation.bad_input", "permission.no_grant"],
    }),
    write("watchdog.rules.remove", "Take a rule away", {
      ...M,
      in: { ruleId },
      out: { removed: t.bool() },
      agent: false,
      emits: ["watchdog.rule_removed"],
      errors: ["validation.not_found", "permission.no_grant"],
    }),
  ],
});
