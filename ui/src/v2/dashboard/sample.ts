// Made-up figures for the harness only; a real screen shows the company's own numbers or says it has none.
import type { SampleSet } from "../provider/types.ts";
import type { NumberInfo, Page, PageAnswer, Value } from "./queries.ts";

const MEANS: [string, string, string, string, string?][] = [
  ["ads", "An ad we have put out.", "ad", "agent_ads"],
  ["leads", "A business that has asked about us.", "lead", "agent_leads"],
  ["replies", "An email a lead wrote back.", "reply", "agent_mail"],
  ["booked calls", "A call with a lead.", "meeting", "agent_calls", "day"],
  ["customers", "A business that has bought from us.", "customer", "agent_leads"],
  ["payments", "Money that arrived.", "payment", "p_admin", "day"],
];
const BY_SPAN: Record<string, [number, number]> = { "booked calls": [3, 2], replies: [19, 24], payments: [18420, 16890] };
const TODAY: Record<string, number> = { ads: 6, leads: 318, customers: 214 };

let numbers: NumberInfo[] = [
  ...MEANS.map(([name, sentence, type, keeper, by]): NumberInfo => ({ name, version: 1, meaning: { sentence, keeper, rule: { kind: "records", type, ...(by ? { by } : {}) } } })),
  { name: "active customers", version: 0, suggested: { suggestionId: "s1", sentence: "A customer whose status is active.", keeper: "agent_leads", by: "agent_leads", rule: { kind: "records", type: "customer", filter: { field: "status", op: "eq", value: "active" } } } },
  { name: "referrals", version: 0, suggested: { suggestionId: "s2", sentence: "A lead whose source is a referral.", keeper: "agent_leads", by: "agent_leads", rule: { kind: "records", type: "lead", filter: { field: "source", op: "eq", value: "referral" } } } },
];
// a change somebody suggests to a number that already counts
numbers = numbers.map((n) => (n.name === "replies" ? { ...n, suggested: { suggestionId: "s3", sentence: "An email a lead wrote back, automatic ones left out.", keeper: "agent_mail", by: "agent_mail", rule: { kind: "records", type: "reply", filter: { field: "automatic", op: "eq", value: false } } } } : n));
const PAGE: Page = {
  items: [
    { name: "ads", x: 7, y: 46, size: 34 }, { name: "leads", x: 25, y: 38, size: 62 }, { name: "replies", x: 28, y: 76, size: 34 },
    { name: "booked calls", x: 47, y: 52, size: 50 }, { name: "customers", x: 68, y: 34, size: 84 }, { name: "payments", x: 90, y: 56, size: 40 },
    { name: "active customers", x: 84, y: 12, size: 28 },
  ],
  links: [
    { from: "ads", to: "leads", verb: "bring in" }, { from: "leads", to: "replies", verb: "write" }, { from: "leads", to: "booked calls", verb: "book" },
    { from: "booked calls", to: "customers", verb: "become" }, { from: "customers", to: "payments", verb: "make" },
  ],
};
const thing = (list: string, one: string, many: string, links: Array<[string, string]> = [], kinds: Array<[string, string]> = []) => ({
  list, one, many, can: ["add", "change"] as Array<"add" | "change">,
  links: links.map(([to, via]) => ({ to, via })), kinds: kinds.map(([name, sentence]) => ({ name, sentence, version: 1 })),
});
const THINGS = [
  thing("ad", "Ad", "Ads"),
  thing("lead", "Lead", "Leads", [["ad", "Came from"]]),
  thing("reply", "Reply", "Replies", [["lead", "Written by"]]),
  thing("meeting", "Meeting", "Meetings", [["lead", "With"]], [["booked calls", "A call with a lead."]]),
  thing("customer", "Customer", "Customers", [["lead", "Was"]], [["customers", "A business that has bought from us."]]),
  thing("payment", "Payment", "Payments", [["customer", "From"]]),
];
const COUNTS: Record<string, number> = { ad: 6, lead: 318, reply: 74, meeting: 41, customer: 214, payment: 1290 };
let draft: Page | null = null;
let shared: Page = PAGE;
let draftAt = 0;

function value(input: unknown): Value {
  const { name, from, to } = input as { name: string; from: string; to: string };
  const n = name.toLowerCase();
  const say = numbers.find((x) => x.name === n)?.meaning?.sentence;
  if (!say) return { known: false, ask: `I don't know "${name}" yet. Where does this number live?` };
  const span = BY_SPAN[n];
  if (!span) return to < "2026-12-01" ? { known: false, why: "This is counted as it stands today, so there is no figure for an earlier day." } : { known: true, value: TODAY[n] ?? 0, sentence: say };
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const whole = from >= "2026-12-01" ? span[0] : span[1];
  return { known: true, value: Math.round((whole * Math.min(days, 22)) / 22), sentence: say, ...(n === "payments" ? { currency: "USD" } : {}) };
}

// which connected apps the sample person has answered about
const answered: string[] = [];
export const sample: SampleSet = {
  "session.principals": () => [
    { id: "agent_ads", name: "Ads agent", kind: "agent" }, { id: "agent_leads", name: "Leads agent", kind: "agent" }, { id: "agent_mail", name: "Mail agent", kind: "agent" },
    { id: "agent_calls", name: "Calls agent", kind: "agent" }, { id: "p_admin", name: "Admin", kind: "person" },
  ],
  "dashboard.page": (): PageAnswer => ({ page: draft ?? shared, mine: draft !== null, ...(draft ? { draftAt } : {}), canPublish: true, answered, zone: "Asia/Bangkok" }),
  "dashboard.numbers": () => numbers,
  "dashboard.things": () => THINGS,
  "dashboard.apps": () => [{ connectionId: "con_stripe", connector: "stripe", title: "Stripe", state: "active" }],
  "dashboard.answer": (input) => {
    answered.push((input as { connectionId: string }).connectionId);
    return { ok: true };
  },
  "dashboard.draft": () => ({
    actions: [["GET", "/v1/customers"], ["POST", "/v1/customers"], ["GET", "/v1/customers/{id}"], ["DELETE", "/v1/customers/{id}"], ["GET", "/v1/invoices"], ["POST", "/v1/invoices/{id}/send"], ["GET", "/v1/balance"]].map(([method, path]) => ({ method, path })),
    refused: [],
  }),
  "dashboard.count": (input) => ({ count: COUNTS[(input as { type: string }).type] ?? 0 }),
  "dashboard.fields": () => THINGS.map((t) => ({ key: t.list, fields: t.links.map((l) => l.to) })),
  "dashboard.reshape": (input) => {
    type Op = { op: string; type: string; def: { title: string; plural?: string; to?: string } };
    for (const { op, type, def } of (input as { ops: Op[] }).ops) {
      const t = THINGS.find((x) => x.list === type)!;
      if (op === "type.update") Object.assign(t, { one: def.title, many: def.plural });
      else t.links.push({ to: def.to!, via: def.title });
    }
    return { applied: 1 };
  },
  "dashboard.value": value,
  "dashboard.save": (input) => {
    draft = (input as { page: Page }).page;
    return { ok: true, draftAt: ++draftAt };
  },
  "dashboard.discard": () => {
    draft = null;
    return { ok: true };
  },
  "dashboard.publish": (input) => {
    if ((input as { draftAt?: number }).draftAt !== (draft ? draftAt : undefined)) throw { sentence: "The page changed since it was last read. Read it again, then publish." };
    shared = draft ?? shared;
    draft = null;
    return { ok: true };
  },
  "numbers.approve": (input) => {
    const { name } = input as { name: string };
    numbers = numbers.map((n) => (n.name === name && n.suggested ? { name, version: 1, meaning: n.suggested } : n));
    return { version: 1 };
  },
  "numbers.dismiss": (input) => {
    numbers = numbers.filter((n) => n.name !== (input as { name: string }).name);
    return { ok: true };
  },
  "numbers.type": () => ({ ok: true }),
};
