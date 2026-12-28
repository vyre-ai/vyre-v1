// The prototype's click-through checks for the Vault, on the sample provider, plus the rule that no value of a secret is ever drawn.
import { showSampleCast } from "../cast.ts";
showSampleCast();
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import type { Page, VItem } from "./queries.ts";
import { createSampleData } from "./sample.ts";
import type { Surface, SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";

type Rig = {
  el: FakeEl;
  s: Surface;
  opened: SurfaceTarget[];
  actions: SurfaceAction[];
  acts: { a: string; input: unknown }[];
};
async function rig(start: string[] = [], data = createSampleData()): Promise<Rig> {
  const el = new FakeEl();
  const opened: SurfaceTarget[] = [],
    actions: SurfaceAction[] = [],
    acts: { a: string; input: unknown }[] = [];
  const spy: SurfaceCtx["data"] = {
    ...data,
    act: async (a, input) => {
      acts.push({ a, input });
      return data.act(a, input);
    },
  };
  const ctx: SurfaceCtx = {
    view: "vault",
    theme: "light",
    now: () => 0,
    later: () => () => {},
    start,
    data: spy,
    onAction: (a) => {
      actions.push(a);
    },
    onOpen: (t) => {
      opened.push(t);
    },
  };
  const s = mount(el as unknown as HTMLElement, ctx);
  await flush();
  return { el, s, opened, actions, acts };
}
const press = async (r: Rig, a: string, id?: string, v?: string) => {
  r.el.press(a, id, v);
  await flush();
};
const pressD = async (r: Rig, d: Record<string, string>) => {
  r.el.pressData(d);
  await flush();
};
const KEY = "sk-" + "ant-api03-" + "Z".repeat(24) + "9Q2x";
/** A provider that answers the same as base, with each item of the two item lists changed by f */
const viaItems =
  (base: SurfaceCtx["data"], f: (it: VItem) => VItem): SurfaceCtx["data"]["get"] =>
  async (q, i) => {
    const out = await base.get(q, i);
    return (q === "vault.items" || q === "vault.providers") && Array.isArray(out) ? (out as VItem[]).map(f) : out;
  };

test("the head counts the items and says what each group does", async () => {
  const { el } = await rig();
  assert.match(
    el.text,
    /13 keys and logins\. 4 run the website, 5 run Demo calls, 3 are AI accounts and 1 is only yours\. 1 expires in 6 days\./,
  );
  assert.match(el.text, /northwind\.co 4/);
  assert.match(el.text, /Demo calls 5/);
  assert.match(el.text, /AI accounts 3/);
  assert.match(el.text, /Only yours 1/);
  assert.match(el.text, /Company card not counted above/);
  assert.match(el.text, /Grouped by what uses it/);
});

test("a count filters to its group; See all brings the rest back; grouping by kind regroups", async () => {
  const r = await rig();
  await press(r, "filter", "calls");
  assert.match(r.el.text, /Premium Inboxes login/);
  assert.doesNotMatch(r.el.text, /Stripe key/);
  assert.match(r.el.text, /See all 13/);
  await press(r, "seeall");
  assert.match(r.el.text, /Stripe key/);
  await press(r, "mode");
  assert.match(r.el.text, /Grouped by kind/);
  assert.match(r.el.text, /13 keys and logins\. 6 are keys, 1 is a login, 4 are sign-ins and 2 are not secrets/);
  assert.match(r.el.text, /Not secrets 2/);
});

test("a row opens in place and says what it is, what it may do, who may use it and when it changes", async () => {
  const r = await rig();
  await press(r, "toggle", "stripe");
  const t = r.el.text;
  for (const s of [
    "What it is",
    "May be used for",
    "POST or GET /v1/charges",
    "GET /v1/customers",
    "Only reaches",
    "api.stripe.com",
    "Who can use it",
    "Where it is used",
    "Last used",
    "Yesterday, by Priya",
    "Changes next",
    "Expires in 6 days",
  ])
    assert.ok(t.includes(s), s);
  assert.match(t, /sk_live_••••••••••••58fd/);
  assert.ok(r.el.has("renew"));
  await press(r, "renew", "stripe");
  assert.match(r.el.text, /Renewal asked for/);
  assert.doesNotMatch(r.el.text, /expires in 6 days/);
  assert.ok(r.actions.some((a) => a["type"] === "renew"));
});

test("there is no way to show a value: no Show button, and nothing sneaked into the data is drawn", async () => {
  const base = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...base,
    get: viaItems(
      base,
      (it) =>
        ({
          ...it,
          value: "LEAKED-VALUE",
          hint: "LEAKED-HINT",
          secret: "LEAKED-SECRET",
          password: "LEAKED-PASSWORD",
        }) as VItem,
    ),
  };
  const r = await rig(["item=stripe"], data);
  for (const id of ["stripe", "lpi", "instantly", "ok"])
    if (!r.el.innerHTML.includes(`data-id="${id}" aria-expanded="true"`)) await press(r, "toggle", id);
  assert.ok(!r.el.innerHTML.includes("LEAKED"));
  assert.ok(!r.el.has("show"));
  assert.ok(!/>Show</.test(r.el.innerHTML));
  assert.match(r.el.text, /Kept in the Vault\. It is never shown\./);
  assert.match(r.el.text, /hello@northwind\.example|northwind\.co/);
});

test("no item shows a value, even a not-secret one; a key shows only a mask the server made", async () => {
  const r = await rig(["item=contact"]);
  assert.ok(!r.el.innerHTML.includes("hello@northwind"));
  assert.match(r.el.text, /Not a secret/);
  await press(r, "toggle", "mail");
  assert.match(r.el.text, /re_live_••••••••••••4d1c/);
});

test("who may use an item: remove, add from the menu", async () => {
  const r = await rig(["item=findymail"]);
  assert.match(r.el.text, /Sage Research/);
  await pressD(r, { a: "rm", id: "findymail", w: "sage" });
  assert.match(r.el.text, /Nobody yet|Book 10 demo calls/);
  assert.doesNotMatch(r.el.text, /Sage Research/);
  await press(r, "addmenu", "findymail");
  assert.ok(r.el.has("add", "findymail"));
  await pressD(r, { a: "add", id: "findymail", w: "priya" });
  assert.match(r.el.text, /Priya Nair Person/);
  assert.deepEqual(
    r.actions.filter((a) => a["type"] === "grant").map((a) => a["who"]),
    ["priya"],
  );
});

test("sharing a password says that filling it in puts it into that page", async () => {
  const base = createSampleData();
  const login = await rig([], {
    ...base,
    get: viaItems(base, (it) => (it.id === "stripe" ? { ...it, kind: "login" } : it)),
  });
  await press(login, "toggle", "stripe");
  assert.match(
    login.el.text,
    /A person who can use this can fill it in their own browser, and that page then gets the password\./,
  );
  const key = await rig();
  await press(key, "toggle", "stripe");
  assert.doesNotMatch(key.el.text, /fill it in their own browser/);
});

test("the company card: per-agent limits move by 25 and never below what is spent", async () => {
  const r = await rig();
  assert.match(r.el.text, /Company Visa ending 4410/);
  assert.match(r.el.text, /\$145 of \$350 in limits this month/);
  await press(r, "toggle", "visa");
  assert.match(r.el.text, /\$84 used/);
  assert.match(r.el.text, /A monthly limit for each agent\./);
  await pressD(r, { a: "lim", i: "0", d: "25" });
  assert.match(r.el.text, /\$145 of \$375/);
  assert.deepEqual(r.actions.at(-1), { type: "limit", agent: "mira", limit: 125 });
  await pressD(r, { a: "lim", i: "1", d: "-25" });
  await pressD(r, { a: "lim", i: "1", d: "-25" });
  await pressD(r, { a: "lim", i: "1", d: "-25" });
  assert.match(r.el.text, /\$145 of \$3\d\d/);
  const rook = r.acts
    .filter((x) => x.a === "vault.limit" && (x.input as { agent: string }).agent === "rook")
    .map((x) => (x.input as { limit: number }).limit);
  assert.ok(
    rook.every((n) => n >= 84),
    String(rook),
  );
});

test("a login says what each agent may do on its site; a press cycles the right and says what it starts or stops", async () => {
  const r = await rig(["item=premium"]);
  assert.match(r.el.text, /Mira may only read premiuminboxes\.com in its own browser\./);
  assert.match(r.el.text, /Rook may act on premiuminboxes\.com in its own browser\./);
  assert.match(r.el.text, /Otto has no access to premiuminboxes\.com\./);
  await pressD(r, { a: "siteright", id: "lpi", k: "mira" });
  assert.match(r.el.text, /Mira may act on premiuminboxes\.com/);
  assert.match(
    r.el.text,
    /Mira can click and type on premiuminboxes\.com, in its own browser, signed in with this login\./,
  );
  await pressD(r, { a: "siteplace", id: "lpi", k: "mira" });
  assert.match(r.el.text, /Mira now works in your Chrome, signed in as you\./);
  assert.match(r.el.text, /Password ••••••••••••••••/);
  assert.ok(r.actions.some((a) => a["type"] === "site" && a["agent"] === "mira"));
});

test("pasting a key: named, added to AI accounts, and the value never lands in the page", async () => {
  const r = await rig();
  assert.equal(r.s.say!(KEY), true);
  await flush();
  assert.match(r.el.text, /This is an Anthropic key/);
  assert.ok(!r.el.innerHTML.includes("ZZZZ"));
  await pressD(r, { a: "addkey", w: "Anthropic" });
  assert.match(r.el.text, /Added to AI accounts/);
  assert.match(r.el.text, /Anthropic key/);
  assert.match(r.el.text, /AI accounts 4/);
  const sent = r.acts.find((x) => x.a === "vault.add.ai")!.input as { provider: string; value: string };
  assert.equal(sent.provider, "Anthropic");
  assert.equal(sent.value, KEY);
  assert.ok(!r.el.innerHTML.includes("ZZZZ"));
  await press(r, "aiopen");
  assert.deepEqual(r.opened.at(-1), { kind: "settings", id: "ai" });
  assert.ok(r.actions.some((a) => a["type"] === "added"));
});

test("a key is sent once: after it is added the page holds nothing to send again", async () => {
  const r = await rig();
  r.s.say!(KEY);
  await flush();
  await pressD(r, { a: "addkey", w: "Anthropic" });
  await pressD(r, { a: "addkey", w: "Anthropic" });
  const vals = r.acts.filter((x) => x.a === "vault.add.ai").map((x) => (x.input as { value?: string }).value);
  assert.equal(vals[0], KEY);
  assert.equal(vals[1], "");
});

test("a key it does not know, an address of a model on this Mac, and an address of an app", async () => {
  Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel", userAgent: "Macintosh" }, configurable: true });
  const r = await rig();
  r.s.say!("q".repeat(30));
  await flush();
  assert.match(r.el.text, /Vyre does not know this key yet/);
  r.s.say!("localhost:11434");
  await flush();
  assert.match(r.el.text, /A model on this Mac at localhost:11434/);
  await pressD(r, { a: "addkey", w: "local", addr: "localhost:11434" });
  assert.match(r.el.text, /Agents can use the model at localhost:11434\./);
  assert.match(r.el.text, /Local model at localhost:11434/);
  r.s.say!("https://app.instantly.ai/campaigns");
  await flush();
  assert.match(r.el.text, /Instantly/);
  assert.match(r.el.text, /Sign in once and Mira learns it\./);
  await pressD(r, { a: "learn", w: "Instantly" });
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "new", view: "Instantly" });
});

test("pasting a login: pick who may use it, generate a password, save", async () => {
  const r = await rig();
  r.s.say!("premiuminboxes.com  jordan@northwind.example  hunter2hunter2");
  await flush();
  assert.match(r.el.text, /A login for premiuminboxes\.com/);
  assert.ok(!r.el.innerHTML.includes("hunter2"));
  await pressD(r, { a: "pick", k: "rook" });
  await press(r, "gen");
  assert.match(
    r.el.text,
    /Made a strong password, 20 characters\. It is saved with the login and never shown to a model\./,
  );
  await pressD(r, { a: "savelogin", h: "premiuminboxes.com" });
  assert.match(r.el.text, /The login for premiuminboxes\.com is saved\./);
  assert.match(r.el.text, /Only yours 2/);
  const sent = r.acts.find((x) => x.a === "vault.add.login")!.input as { agents: string[]; generated: boolean };
  assert.deepEqual(sent.agents, ["rook"]);
  assert.equal(sent.generated, true);
  assert.ok(r.actions.some((a) => a["type"] === "login"));
});

test("pasting an .env names each line and puts it away; no value is drawn", async () => {
  const r = await rig(["paste"]);
  assert.match(r.el.text, /5 keys found/);
  assert.match(r.el.text, /Instantly key INSTANTLY_API_KEY Only yours, kept by name/);
  assert.match(r.el.text, /Anthropic key ANTHROPIC_API_KEY Only yours/);
  assert.match(r.el.text, /A secret named DATABASE_URL DATABASE_URL Only yours, kept by name/);
  assert.ok(!/live_a{8}|ant-api03-c{8}|pw@db/.test(r.el.innerHTML));
  await press(r, "addenv");
  assert.match(r.el.text, /This is a sample\. Paste your own to save it\./);
  assert.ok(!r.acts.some((x) => x.a === "vault.add.env"), "a demo paste is never saved");
  const real = await rig();
  real.s.say!(["ONE_KEY=inst_" + "live_" + "a".repeat(16), "TWO=plain"].join("\n"));
  await flush();
  await press(real, "addenv");
  assert.match(real.el.text, /Added 2 to the Vault/);
});

test("finding by what an item is for", async () => {
  const r = await rig(["findkey"]);
  assert.match(r.el.text, /Mail key/);
  assert.match(r.el.text, /matches|One match/);
  await press(r, "clear");
  assert.doesNotMatch(r.el.text, /Best match first/);
  r.s.say!("zzzz qqqq");
  await flush();
  assert.match(r.el.text, /Nothing matches/);
});

test("export asks first, lists every name with its value hidden, and needs a second yes", async () => {
  const r = await rig();
  await press(r, "export");
  assert.match(r.el.text, /Export 12 secrets to a\s?\.env file\?/);
  assert.match(r.el.text, /This waits for your OK\. An agent cannot export/);
  await press(r, "askreview");
  assert.match(r.el.text, /Stripe key value hidden/);
  assert.match(r.el.text, /Company Visa ending 4410 value hidden/);
  assert.doesNotMatch(r.el.text, /Contact address value hidden/);
  await press(r, "askyes");
  assert.match(r.el.text, /Exported/);
  assert.ok(r.actions.some((a) => a["type"] === "export"));
  const n = await rig();
  await press(n, "export");
  await press(n, "askno");
  assert.doesNotMatch(n.el.text, /Export 12 secrets/);
});

test("the start tokens", async () => {
  assert.match((await rig(["for=calls"])).el.text, /Demo calls uses 5 of your 13 keys and logins\./);
  assert.match((await rig(["for=calls"])).el.text, /Sends the emails and reads replies/);
  assert.match((await rig(["for=website"])).el.text, /northwind\.co uses 4 of your 13/);
  assert.match((await rig(["bykind"])).el.text, /Grouped by kind/);
  assert.match((await rig(["paste=key"])).el.text, /This is an Anthropic key/);
  assert.match((await rig(["paste=url"])).el.text, /Sign in once and Mira learns it\./);
  assert.match((await rig(["paste=login"])).el.text, /A login for premiuminboxes\.com/);
  assert.match((await rig(["providers"])).el.text, /This is a Gemini key|This is an? \w+ key/);
  assert.match((await rig(["generate"])).el.text, /Made a strong password/);
  assert.match((await rig(["export"])).el.text, /Export 12 secrets/);
  assert.match((await rig(["shared"])).el.text, /Where it is used/);
  assert.match((await rig(["dnc"])).el.text, /Every send is checked against Do not contact: 412 people/);
  assert.match(
    (await rig(["sites"])).el.text,
    /Sage can look at premiuminboxes\.com but not click, type or send there\./,
  );
});

test("pressing where an item is used, how it was learned, or its check opens that place", async () => {
  const r = await rig(["item=instantly"]);
  await pressD(r, { a: "useopen", u: "calls" });
  assert.deepEqual(r.opened.at(-1), { kind: "project", id: "calls" });
  await press(r, "learned", "instantly");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "instantly" });
  await press(r, "check", "instantly");
  assert.deepEqual(r.opened.at(-1), { kind: "data", id: "dnc" });
  assert.match(r.el.text, /Also used by|Instantly key/);
});

test("text from data is set as text, never as markup", async () => {
  const base = createSampleData();
  const evil = '<img src=x onerror="alert(1)">';
  const data: SurfaceCtx["data"] = {
    ...base,
    get: viaItems(base, (it) => ({
      ...it,
      name: evil + it.name,
      short: evil,
      hint: evil,
      what: evil,
      hosts: [evil],
      allow: [{ methods: ["GET"], path: evil }],
      who: it.who.map((w) => ({ ...w, name: evil })),
    })),
  };
  const r = await rig([], data);
  for (const id of ["stripe", "lpi", "contact"]) await press(r, "toggle", id);
  assert.ok(!r.el.innerHTML.includes("<img"));
  assert.ok(r.el.innerHTML.includes("&lt;img"));
});

test("two mounts never share state; Escape clears a paste; unmount lets go", async () => {
  const a = await rig(),
    b = await rig();
  await press(a, "toggle", "stripe");
  assert.match(a.el.text, /What it is/);
  assert.doesNotMatch(b.el.text, /What it is/);
  a.s.say!(KEY);
  await flush();
  assert.match(a.el.text, /This is an Anthropic key/);
  a.el.key("Escape");
  await flush();
  assert.doesNotMatch(a.el.text, /This is an Anthropic key/);
  a.s.unmount();
  assert.equal(a.el.listeners("click"), 0);
  assert.equal(a.el.innerHTML, "");
  assert.equal(a.s.hint!(), "Paste a key or say what you need");
});

test("a hint that is not a mask is never drawn", async () => {
  const base = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...base,
    get: viaItems(base, (it) => ({ ...it, hint: it.id === "stripe" ? "PLAIN-REALVALUEHERE1234" : it.hint })),
  };
  const r = await rig(["item=stripe"], data);
  assert.ok(!r.el.innerHTML.includes("REALVALUE"));
  assert.match(r.el.text, /Key ••••••••••••••••/);
});

test("clearing a paste, and unmounting, tell the Vault to drop anything it holds", async () => {
  const r = await rig();
  r.s.say!(KEY);
  await flush();
  await press(r, "clear");
  assert.ok(r.acts.some((x) => x.a === "vault.discard"));
  const n = r.acts.length;
  r.s.unmount();
  await flush();
  assert.ok(r.acts.length > n);
});

test("a failed add still forgets the paste", async () => {
  const base = createSampleData();
  const data: SurfaceCtx["data"] = {
    ...base,
    act: async (a, i) => {
      if (a === "vault.add.ai") throw new Error("down");
      return base.act(a, i);
    },
  };
  const r = await rig([], data);
  r.s.say!(KEY);
  await flush();
  await pressD(r, { a: "addkey", w: "Anthropic" });
  await pressD(r, { a: "addkey", w: "Anthropic" });
  const vals = r.acts.filter((x) => x.a === "vault.add.ai").map((x) => (x.input as { value?: string }).value);
  assert.equal(vals[0], KEY);
  assert.equal(vals[1], "");
});

test("a URL in a paste suggests only its host; it is stored only after one press, never the user name", async () => {
  const r = await rig();
  r.s.say!("https://ghp_TOKEN123:x-oauth-basic@github.com/o/r");
  await flush();
  assert.match(r.el.text, /Only allow it to reach github\.com\s?\? Allow this host/);
  assert.ok(!r.el.innerHTML.includes("ghp_TOKEN123"));
  await pressD(r, { a: "savelogin", h: "github.com" });
  const first = r.acts.find((x) => x.a === "vault.add.login")!.input as { host?: string; value: string };
  assert.equal(first.host, undefined);
  const q = await rig();
  q.s.say!("https://bob:pa@ss@example.com/x");
  await flush();
  assert.match(q.el.text, /reach example\.com\s?\?/);
  await press(q, "allowhost");
  assert.match(q.el.text, /Allowed\. Press to undo/);
  await pressD(q, { a: "savelogin", h: "example.com" });
  const sent = q.acts.find((x) => x.a === "vault.add.login")!.input as { host?: string };
  assert.equal(sent.host, "example.com");
  const n = await rig();
  n.s.say!("user:p@ss:word@host");
  await flush();
  assert.doesNotMatch(n.el.text, /Allow this host/);
});

test("the suggested host is where a browser would go, with its port; a backslash trick suggests nothing", async () => {
  const { suggestHost } = await import("./host.ts");
  assert.equal(suggestHost("https://example.com:8443/x"), "example.com:8443");
  assert.equal(suggestHost("https://bob:pa@ss@example.com/x"), "example.com");
  assert.equal(suggestHost("https://evil.com\\@good.com/"), undefined);
  assert.equal(suggestHost("https://169.254.169.254/latest"), undefined);
  assert.equal(suggestHost("https://example.com:99999/"), undefined);
  assert.equal(suggestHost("user:p@ss:word@host"), undefined);
  // Names that point at private or metadata addresses (metadata.google.internal, a.localhost) pass this check on purpose:
  // the server's guard (lib/net-guard.ts) refuses private and metadata addresses at connect time, whatever the allow-list says.
  assert.equal(suggestHost("https://metadata.google.internal/"), "metadata.google.internal");
});

test("a Space that can answer nothing yet shows a quiet empty state", async () => {
  const none: SurfaceCtx["data"] = { ...createSampleData(), get: async () => null };
  const r = await rig([], none);
  assert.match(r.el.text, /Nothing here yet\./);
  r.s.say!("sk-" + "ant-api03-" + "x".repeat(20));
  await flush();
  assert.match(r.el.text, /This is an Anthropic key/);
});

test("the exported sample set runs the surface through the sample provider", async () => {
  const { createSampleProvider } = await import("../provider/sample.ts");
  const { sample } = await import("./sample.ts");
  const r = await rig([], createSampleProvider(sample));
  assert.match(r.el.text, /13 keys and logins/);
  await press(r, "toggle", "findymail");
  await pressD(r, { a: "rm", id: "findymail", w: "sage" });
  assert.doesNotMatch(r.el.text, /Sage Research/);
});

test("in a company a key is not added until the person says who it is for, and goes where they said", async () => {
  for (const [choice, sent] of [
    ["everyone", "vault.add.ai-everyone"],
    ["me", "vault.add.ai"],
  ] as const) {
    const base = createSampleData();
    const get: SurfaceCtx["data"]["get"] = async (q, i) =>
      q === "session.space"
        ? { kind: "team" }
        : q === "vault.may-share"
          ? { mayShare: true, spaceKeyId: "" }
          : base.get(q, i);
    const r = await rig([], { ...base, get });
    r.s.say!(KEY);
    await flush();
    await pressD(r, { a: "addkey", w: "Anthropic" });
    assert.deepEqual(
      r.acts.filter((x) => x.a.startsWith("vault.add.ai")),
      [],
    );
    await pressD(r, { a: "keywho", v: choice });
    await pressD(r, { a: "addkey", w: "Anthropic" });
    assert.deepEqual(
      r.acts.filter((x) => x.a.startsWith("vault.add.ai")).map((x) => [x.a, (x.input as { value: string }).value]),
      [[sent, KEY]],
    );
    assert.ok(!r.el.innerHTML.includes("ZZZZ"));
  }
});
