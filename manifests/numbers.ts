// numbers (lane L3): what a number means, in one place. "Booked call" has one exact rule, and the Dashboard, agents, automations and the TV all read it (DESIGN-AGENTS-2.0 parts 8 and 20).
// DECISION: agents and members suggest a meaning; only a person who manages the Space puts it in force, by their own press. A personal meaning changes only the answers asked for with mine.
// DECISION: a number is worked out as the caller, through records.counts and records.query, so nobody learns a number from a list they may not open. A number that cannot be worked out in full is
//           answered as unknown with the reason, never as zero, a part or a guess.
// DECISION: a meaning is not a kernel resource. Every capability binds to the Space at level member and the handlers decide who changes what.
import { defineManifest, ev, read, t, write } from "../packages/contracts/src/index.ts";

const M = { level: "member" } as const;
/** Offered to agents as tools. Approving, turning down, typing and your own meaning are a person's press, so agents are not shown them. */
const A = { ...M, tool: "records" } as const;
const name = t.str({ minLength: 1, maxLength: 60, examples: ["booked call"] });
const sentence = t.str({
  minLength: 1,
  maxLength: 200,
  description: "What it means, in words a person reads",
  examples: ["A call the client agreed to, counted on the day of the call"],
});
const day = t.str({ minLength: 10, maxLength: 10, description: "A day, YYYY-MM-DD", examples: ["2026-12-01"] });
const rule = t.obj({
  kind: t.enm("records", "typed", "tasks"),
  type: t.opt(t.str({ description: "records: the list it is counted from", examples: ["meeting"] })),
  filter: t.opt(t.json()),
  by: t.opt(
    t.str({
      description:
        "records: the date field that says when it happened. With it the number is how many happened in a period; without it, how many there are today",
    }),
  ),
  sum: t.opt(t.str({ description: "records: add up this number or money field in place of counting rows" })),
});
// kind "tasks" is the asking person's own open tasks, so it takes no other field
const meaning = t.obj({ sentence, rule, keeper: t.opt(t.str()) });
const suggestion = t.obj({
  suggestionId: t.str(),
  sentence,
  rule,
  keeper: t.opt(t.str()),
  by: t.str(),
  at: t.ts(),
});
const number = t.obj({
  name,
  meaning: t.opt(meaning),
  version: t.int(),
  approvedBy: t.opt(t.str()),
  suggestions: t.opt(t.arr(suggestion)),
  yours: t.opt(meaning),
});
const nameOnly = { name };
const thing = t.obj({
  list: t.str(),
  one: t.str(),
  many: t.str(),
  kinds: t.arr(t.obj({ name, sentence, version: t.int() })),
  links: t.arr(t.obj({ to: t.str(), via: t.str() })),
  can: t.arr(t.enm("add", "change", "remove")),
});

export default defineManifest({
  id: "numbers",
  title: "Numbers",
  owner: "L3",
  events: [
    ev("numbers.suggested", "A meaning was suggested for a number", { p: nameOnly, subject: ["entity", "/name"] }),
    ev("numbers.approved", "A meaning is now the company's", {
      p: { name, version: t.int() },
      subject: ["entity", "/name"],
    }),
    ev("numbers.dismissed", "A suggested meaning was turned down", { p: nameOnly, subject: ["entity", "/name"] }),
    ev("numbers.review_due", "Suggested meanings are waiting for an admin, brought up once a week", {
      p: { count: t.int(), names: t.str() },
      subject: ["entity", "/names"],
      notify: "numbers.review",
    }),
    ev("numbers.typed", "A person typed a number in", { p: nameOnly, subject: ["entity", "/name"] }),
  ],
  capabilities: [
    read("numbers.list", "Every number that has a meaning or a suggested one", {
      ...A,
      out: { numbers: t.arr(number) },
    }),
    read("numbers.get", "What one number means: the company's rule, a suggestion waiting, your own meaning", {
      ...A,
      in: { name },
      out: { number: t.opt(number) },
    }),
    read(
      "numbers.things",
      "What the business is made of: each list is a thing, with how it connects, the kinds the company has named (a meaning that counts rows, such as a customer) and what you may do with it",
      { ...A, out: { things: t.arr(thing) } },
    ),
    read(
      "numbers.value",
      "The number itself, worked out from the company's rule. When it is not known the answer says why, or asks where it lives: say that to the person, never fill in a number",
      {
        ...A,
        in: {
          name,
          from: t.opt(day),
          to: t.opt(day),
          mine: t.opt(t.bool({ description: "Use the asking person's own meaning when they have one" })),
        },
        out: {
          known: t.bool(),
          value: t.opt(t.num()),
          currency: t.opt(t.str()),
          asOf: t.opt(day),
          meaning: t.opt(t.enm("company", "yours")),
          sentence: t.opt(sentence),
          version: t.opt(t.int()),
          ask: t.opt(t.str()),
          why: t.opt(t.str()),
        },
      },
    ),
    write("numbers.suggest", "Suggest what a number or a kind of thing (a customer) means, or a change to it. Nothing changes until a person approves", {
      ...A,
      in: { name, sentence, rule, keeper: t.opt(t.str()) },
      out: { suggestionId: t.str() },
      // review_due is raised later by the weekly look, which may emit only what a capability here declares
      emits: ["numbers.suggested", "numbers.review_due"],
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
    write("numbers.approve", "A person who manages the Space makes a suggested meaning the company's", {
      ...M,
      gate: { act: "authority", scope: "rules", when: "gate.after_outside(input)" },
      in: { name, suggestionId: t.str() },
      out: { version: t.int() },
      emits: ["numbers.approved"],
      audit: "always",
      errors: ["validation.not_found", "permission.no_grant"],
    }),
    write("numbers.dismiss", "Turn down a suggested meaning (a person who manages the Space, or who suggested it)", {
      ...M,
      gate: { act: "authority", scope: "rules", when: "gate.after_outside(input)" },
      in: { name, suggestionId: t.str() },
      out: { ok: t.bool() },
      emits: ["numbers.dismissed"],
      errors: ["validation.not_found", "permission.no_grant"],
    }),
    write("numbers.mine", "Your own meaning for a number, used only for your own answers; leave sentence and rule out to drop it", {
      ...M,
      // it changes what a number answers for its person: after outside words an agent asks first
      gate: { act: "authority", scope: "data", when: "gate.after_outside(input)" },
      in: { name, sentence: t.opt(sentence), rule: t.opt(rule) },
      out: { ok: t.bool() },
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
    write("numbers.type", "A person types in a number that no list holds. For a name with no meaning yet, an admin's first typing makes it a company number", {
      ...M,
      gate: { act: "authority", scope: "data", when: "gate.after_outside(input)" },
      in: { name, value: t.num(), on: t.opt(day) },
      out: { ok: t.bool() },
      emits: ["numbers.typed", "numbers.approved"],
      errors: ["validation.precondition_failed", "permission.no_grant"],
    }),
  ],
});
