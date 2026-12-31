// The prototype's Northwind Vault, answering every query and action. Made-up names and numbers; no value of any secret exists here.
import type { Actions, Allow, Card, Done, Group, Holder, Page, Queries, SiteRule, Use, VItem } from "./queries.ts";
import type { SurfaceData as Data } from "../surface.ts";
import type { SampleSet } from "../provider/types.ts";

const H = (id: string, name: string, note: string, kind: Holder["kind"]): Holder => ({ id, name, note, kind });
export const HOLDERS: Holder[] = [
  H("jordan", "Jordan Lee", "Owner", "person"), H("priya", "Priya Nair", "Person", "person"), H("sam", "Sam Ortiz", "Person", "person"),
  H("mira", "Mira", "Builder", "agent"), H("otto", "Otto", "Reviewer", "agent"), H("sage", "Sage", "Research", "agent"), H("rook", "Rook", "Operations", "agent"),
  H("g:calls", "Book 10 demo calls", "Goal", "goal"), H("s:website", "northwind.co", "Site", "site"),
];
const EXTRA: Holder[] = [H("a:ads", "Ads", "App", "app"), H("a:invoice", "Invoice run", "App", "app")];
const hd = (id: string): Holder => HOLDERS.concat(EXTRA).find((h) => h.id === id)!;
const AGENTS = ["mira", "otto", "sage", "rook"];

const U: Record<string, Use> = {
  website: { id: "website", name: "northwind.co", open: { kind: "site", id: "website" } },
  calls: { id: "calls", name: "Demo calls", open: { kind: "project", id: "calls" } },
  invoice: { id: "invoice", name: "Invoice run", open: { kind: "project", id: "invoice" } },
  ads: { id: "ads", name: "Ads", open: { kind: "project", id: "ads" } },
};
const GROUPS: Group[] = [
  { id: "website", title: "northwind.co", one: "runs the website", many: "run the website" },
  { id: "calls", title: "Demo calls", one: "runs Demo calls", many: "run Demo calls" },
  { id: "ai", title: "AI accounts", one: "is an AI account", many: "are AI accounts" },
  { id: "mine", title: "Only yours", one: "is only yours", many: "are only yours" },
];
const al = (methods: string[], path: string): Allow => ({ methods, path });

type Seed = Omit<VItem, "who" | "uses"> & { who: string[]; uses: string[] };
const SEED: Seed[] = [
  { id: "stripe", name: "Stripe key", group: "website", kind: "key", how: "API", short: "Takes card payments", what: "The live Stripe key. It lets the site charge cards for the three plans.", forThere: "Takes card payments on the pricing page", uses: ["website", "invoice"], who: ["s:website", "jordan", "priya"], next: "Expires in 6 days", status: "Expires in 6 days", warn: true, used: "Yesterday, by Priya", hint: "sk_live_••••••••••••58fd", hosts: ["api.stripe.com"], allow: [al(["POST", "GET"], "/v1/charges"), al(["GET"], "/v1/customers")] },
  { id: "mail", name: "Mail key", group: "website", kind: "key", how: "API", short: "Sends the contact form and receipts", what: "A sending key Mira made on 2 December. The site uses it to mail you each contact form and to email receipts.", forThere: "Mails you each contact form and sends receipts", uses: ["website", "invoice"], who: ["mira", "s:website"], next: "Changes on 2 March", status: "Changes 2 March", used: "Today, 09:12, by the site", hint: "re_live_••••••••••••4d1c", hosts: ["api.resend.com"], allow: [al(["POST"], "/emails")] },
  { id: "contact", name: "Contact address", group: "website", kind: "plain", short: "Where the contact form sends its messages", what: "The address the contact form delivers to.", forThere: "Where the contact form delivers its messages", uses: ["website"], who: ["s:website"], next: "Does not change", status: "Not a secret", used: "Today, 09:12, by the site", value: "hello@northwind.example", note: "Not a secret, kept here so the site can read it." },
  { id: "analytics", name: "Analytics id", group: "website", kind: "plain", short: "Counts visits to the site", what: "The id that tells the analytics tool which site a visit belongs to.", forThere: "Counts visits to the pages", uses: ["website", "ads"], who: ["s:website", "a:ads"], next: "Does not change", status: "Not a secret", used: "Today, by the site", value: "NW-4821907", note: "Not a secret, kept here so the site can read it." },
  { id: "instantly", name: "Instantly key", group: "calls", kind: "key", how: "API", short: "Sends the emails and reads replies", what: "Sends the campaign emails and reads the replies.", forThere: "Sends the emails and reads replies", uses: ["calls"], who: ["jordan", "mira", "otto", "g:calls"], next: "No expiry", status: "", used: "2 min ago by Mira", hint: "inst_live_••••••••••••9c1e", learn: "instantly", hosts: ["api.instantly.ai"], allow: [al(["POST", "GET"], "/api/v2/campaigns"), al(["GET"], "/api/v2/emails")], check: { line: "Every send is checked against Do not contact: 412 people", open: { kind: "data", id: "dnc" } } },
  { id: "findymail", name: "Findymail key", group: "calls", kind: "key", how: "API", short: "Checks that emails are real", what: "Checks that an address is real before Mira sends to it.", forThere: "Checks emails before they are sent to", uses: ["calls"], who: ["sage", "g:calls"], next: "No expiry", status: "", used: "11 min ago by Sage", hint: "fm_live_••••••••••••3b70", learn: "findymail", hosts: ["app.findymail.com"], allow: [al(["POST"], "/api/verify")] },
  { id: "apollo", name: "Apollo key", group: "calls", kind: "key", how: "API", short: "Finds clinics to write to", what: "Searches for companies and people. Export is held for your OK.", forThere: "Finds clinics to write to", uses: ["calls"], who: ["sage", "g:calls"], next: "No expiry", status: "", used: "11 min ago by Sage", hint: "apo_••••••••••••d5a2", learn: "apollo", hosts: ["api.apollo.io"], allow: [al(["POST"], "/v1/mixed_companies/search")] },
  { id: "lpi", name: "Premium Inboxes login", group: "calls", kind: "login", how: "Browser", short: "The sending inboxes", what: "The login for the site that holds the sending inboxes. Rook signs in with it in its own browser.", forThere: "Signs in to the sending inboxes", uses: ["calls"], who: ["rook", "g:calls"], next: "Changes when you ask", status: "", used: "Last night, 02:00, by Rook", site: "premiuminboxes.com", user: "jordan@northwind.example", learn: "premium", hosts: ["premiuminboxes.com"] },
  { id: "gcal", name: "Google Calendar", group: "calls", kind: "signin", how: "MCP", short: "The booking link", what: "Reads and adds events so a booked call lands on the calendar.", forThere: "Holds the booking link and adds booked calls", uses: ["calls"], who: ["jordan", "mira", "g:calls"], next: "Signs in again in 24 days", status: "", used: "Yesterday, by Mira", oauth: true, learn: "google-calendar", hosts: ["calendar.googleapis.com"] },
  { id: "cw", name: "Claude Work", group: "ai", kind: "signin", short: "64% of this session, resets 18:00", uses: [], who: ["mira", "rook"], next: "Resets 18:00", account: { pct: 64, right: "64%" } },
  { id: "cp", name: "Claude Personal", group: "ai", kind: "signin", short: "38% of the week, resets Monday", uses: [], who: ["sage"], next: "Resets Monday", account: { pct: 38, right: "38%" } },
  { id: "gp", name: "ChatGPT Plus, through Codex", group: "ai", kind: "signin", short: "22% of the week, resets Sunday", uses: [], who: ["otto"], next: "Resets Sunday", account: { pct: 22, right: "22%" } },
  { id: "ok", name: "OpenAI key", group: "mine", kind: "key", short: "$14 of a $50 limit this month", uses: [], who: ["jordan"], next: "Monthly limit $50", account: { pct: 28, right: "$14" }, hosts: ["api.openai.com"], allow: [al(["POST"], "/v1/chat/completions"), al(["POST"], "/v1/responses")] },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function seedPage(): Page {
  const items: VItem[] = SEED.map((s) => {
    const it: VItem = { ...s, who: s.who.map(hd), uses: s.uses.map((u) => U[u]!) };
    if (s.kind === "login") {
      it.sites = AGENTS.map((k): SiteRule => ({ agent: hd(k), right: s.who.includes(k) ? "act" : "none", place: "own" }));
      it.sites[0]!.right = "read";
    }
    return it;
  });
  const card: Card = { last: "4410", limits: [["mira", 100, 0], ["rook", 150, 84], ["sage", 100, 61], ["otto", 0, 0]].map(([a, l, u]) => ({ agent: hd(a as string), limit: l as number, used: u as number })) };
  return { groups: GROUPS, items, card, holders: HOLDERS };
}

/** A provider whose state lives in this closure. Two providers never share state. */
export function createSampleData(): Data {
  const page = seedPage();
  const get = (id: string) => page.items.find((x) => x.id === id);
  const ok = (extra?: Partial<Done>): Done => ({ ok: true, ...extra });
  const share = (id: string, holder: string, on: boolean): Done => {
    const it = get(id); const h = page.holders.concat(EXTRA).find((x) => x.id === holder); if (!it || !h) return { ok: false };
    if (on && !it.who.some((w) => w.id === holder)) it.who.push(h);
    if (!on) it.who = it.who.filter((w) => w.id !== holder);
    return ok();
  };
  const acts: { [K in keyof Actions]: (i: Actions[K]["in"]) => Done } = {
    // the sample Vault holds no value of any secret, so there is nothing to show, change or delete
    "vault.reveal": () => ({ ok: false }),
    "vault.change": () => ({ ok: false }),
    "vault.delete": () => ({ ok: false }),
    "vault.restore": () => ({ ok: false }),
    "vault.grant": ({ id, holder }) => share(id, holder, true),
    "vault.revoke": ({ id, holder }) => share(id, holder, false),
    "vault.renew": ({ id }) => { const it = get(id); if (!it) return { ok: false }; it.warn = false; it.status = ""; it.next = "Renewal asked for"; return ok(); },
    "vault.limit": ({ agent, limit }) => { const l = page.card?.limits.find((x) => x.agent.id === agent); if (!l) return { ok: false }; l.limit = Math.max(l.used, limit); return ok(); },
    "vault.site": ({ id, agent, right, place }) => { const r = get(id)?.sites?.find((x) => x.agent.id === agent); if (!r) return { ok: false }; r.right = right; r.place = place; return ok(); },
    "vault.add.ai": ({ provider, address }) => {
      const n = provider === "local" ? "Local model at " + (address ?? "") : provider === "OpenAI" ? "OpenAI key (second)" : provider + " key";
      const id = "k" + page.items.length;
      page.items.push({ id, name: n, group: "ai", kind: provider === "local" ? "signin" : "key", short: provider === "local" ? "On this Mac, no key" : "$0 this month", uses: [], who: [], next: "Not used yet", account: { pct: 0, right: provider === "local" ? "Free" : "$0" } });
      return ok({ id });
    },
    "vault.add.ai-everyone": ({ provider, value }) => acts["vault.add.ai"]({ provider, value }),
    "vault.add.login": ({ site, agents }) => {
      const id = "l" + page.items.length + "n", nice = site.split(".")[0]!.replace(/^./, (c) => c.toUpperCase());
      page.items.push({ id, name: nice + " login", group: "mine", kind: "login", how: "Browser", short: site, what: "A login you added. Agents use it only where you said.", forThere: site, uses: [], who: agents.map(hd), next: "Changes when you ask", status: "", used: "Not used yet", site, user: "jordan@northwind.example", hosts: [site], sites: AGENTS.map((k): SiteRule => ({ agent: hd(k), right: agents.includes(k) ? "act" : "none", place: "own" })) });
      return ok({ id: slug(id) });
    },
    "vault.add.env": ({ value }) => {
      let n = 0;
      for (const line of value.split("\n")) {
        const m = line.trim().match(/^(?:export\s+)?([A-Za-z][A-Za-z0-9_]*)\s*=/); if (!m) continue;
        n++; page.items.push({ id: "n" + page.items.length, name: m[1]!, group: "mine", kind: "key", short: "A secret kept by name", what: "A value kept by name. Only you can read it.", uses: [], who: [], next: "Changes when you ask", used: "Not used yet" });
      }
      return ok({ added: n });
    },
    "vault.discard": () => ok(),
    "vault.rename": () => ok(),
    "vault.field.add": () => ok(),
    "vault.field.remove": () => ok(),
    "vault.export.mine": () => ({ ok: true, value: "https://northwind.example/exports/sample" }),
    "vault.export.item": () => ({ ok: true, value: "https://northwind.example/exports/sample" }),
    "vault.export.link": () => ({ ok: true, value: "https://northwind.example/exports/sample" }),
    "vault.export.stop": () => ok(),
    "vault.folder.make": () => ok(),
    "vault.ask.give": () => ({ ok: false }),
    "vault.ask.no": () => ok(),
  };
  const reads: { [K in keyof Queries]: (i: Queries[K]["in"]) => Queries[K]["out"] } = {
    "vault.items": () => page.items.filter((x) => !x.account),
    "vault.providers": () => page.items.filter((x) => !!x.account),
    "vault.health": () => [],
    "vault.people": ({ kind }) => page.holders.filter((h) => h.kind === kind),
    "vault.asks": () => [],
    "vault.history": () => [],
    "vault.exports": () => [],
    "vault.others": () => page.holders.filter((h) => h.kind !== "person" && h.kind !== "agent"),
    "vault.shares": () => null as unknown as { kind: string; id: string }[],
    "vault.folder": () => "f_mine",
    "vault.may-share": () => ({ mayShare: false, spaceKeyId: "" }),
    "vault.groups": () => page.groups,
    "vault.card": () => page.card,
    "vault.item": () => ({ may: { reveal: false, change: false, delete: false }, fields: [] }),
  };
  return {
    get: async (q, input) => { const f = (reads as Record<string, (i: unknown) => unknown>)[q]; if (!f) throw new Error("no query " + q); return structuredClone(f(input ?? {})); },
    act: async (a, input) => { const f = (acts as Record<string, (i: unknown) => Done>)[a]; if (!f) throw new Error("no action " + a); return f(input); },
    watch: () => () => {},
    stream: (_n, _i, on) => { on.state("unavailable"); return { send() {}, close() {} }; },
  };
}

/** The sample set the app's sample mode reads: every name answers from one sample provider (state kept for the life of the page, as the goal surface does). */
const READS = ["vault.items", "vault.providers", "vault.health", "vault.people", "vault.others", "vault.asks", "vault.shares", "vault.folder", "vault.groups", "vault.card", "vault.item", "vault.history", "vault.may-share", "vault.exports"];
const ACTS = ["vault.folder.make", "vault.grant", "vault.revoke", "vault.renew", "vault.limit", "vault.site", "vault.add.ai", "vault.add.ai-everyone", "vault.add.login", "vault.add.env", "vault.discard", "vault.rename", "vault.field.add", "vault.field.remove", "vault.export.mine", "vault.export.item", "vault.export.link", "vault.export.stop", "vault.reveal", "vault.ask.give", "vault.ask.no", "vault.change", "vault.delete", "vault.restore"];
export const sample: SampleSet = (() => {
  const d = createSampleData();
  return Object.fromEntries([...READS, ...ACTS].map((n) => [n, (input: unknown) => (ACTS.includes(n) ? d.act(n, input) : d.get(n, input))]));
})();
