// Connect your company: Google Workspace or Microsoft 365, walked one step at a time, then who comes in. For whoever manages connections; the server says which step is next.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { keepSecret, secretMaps } from "./keep-secret.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

type Provider = "google" | "microsoft";
type Kind = "mail" | "calendar" | "files";
interface Step { id: string; title: string; done: boolean; optional?: boolean }
interface Status {
  started: boolean; provider?: Provider; title?: string; data?: Record<Kind, boolean>; steps?: Step[]; next?: string;
  connected?: boolean; mapped?: number; excluded?: string[]; space?: string; clientId?: string; probeLine?: string; lastSweep?: string;
}
interface Member { email: string; mapped: boolean; excluded: boolean }
interface Person { email: string; name?: string; suspended: boolean; userId?: string }

const NAME: Record<Provider, string> = { google: "Google", microsoft: "Microsoft" };
const KEY: Record<Provider, { name: string; days?: number }> = { google: { name: "Google_DWD" }, microsoft: { name: "Microsoft_App", days: 600 } };
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });
const secrets = secretMaps("coco");
const reads = ["company.status", "company.script", "company.access_log", "google.dwd.scopes", "google.dwd.members", "google.directory.list",
  "ms.consent.status", "ms.consent.link", "ms.consent.policy_snippet", "ms.consent.members", "ms.directory.list"];
const writes = ["company.start", "company.check", "company.probe", "company.people_done", "company.connect", "company.disconnect", "identity.sso_link",
  "google.dwd.setup", "google.dwd.set_excluded", "google.directory.import", "ms.consent.setup", "ms.consent.verify", "ms.consent.set_excluded", "ms.directory.import"];

export const mapsCompanyConnect: Maps = {
  get: { ...Object.fromEntries(reads.map((cap) => [`coco.${cap}`, passing(cap)])), ...secrets.get },
  act: { ...Object.fromEntries(writes.map((cap) => [`coco.${cap}`, { cap }])), ...secrets.act },
};

/** A link only to a web address; anything else the server said is not made pressable. */
const link = (url: unknown, label: string): string =>
  typeof url === "string" && /^https?:\/\//i.test(url) ? `<a href="${E(url)}" target="_blank" rel="noopener noreferrer">${label}</a>` : "";

/** Pasted text that is not JSON reads as nothing, and the caller says what to paste. */
const parsed = (text: string): unknown => {
  try { return JSON.parse(text); } catch { return null; }
};

/** What the pasted key must look like before it is stored. */
function keyProblem(provider: Provider, text: string): string | null {
  const v: Dyn = parsed(text);
  if (provider === "google")
    return v?.type === "service_account" && v.client_email && v.private_key ? null : "That is not the whole key file. Paste everything in vyre-key.json.";
  return typeof v?.clientId === "string" && typeof v.tenantId === "string" ? null : "Paste the whole line the script printed.";
}

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  const b = makeBlock(c, "coco");
  let may_ = false, loaded = false;
  let s: Status | null = null;
  let want: Record<Kind, boolean> = { mail: true, calendar: true, files: true };
  /** What the current step needs, read when the step is. */
  let help: Dyn = {};
  let members: Member[] = [], people: Person[] | null = null, more = "", log: Dyn[] | null = null;
  let invited: { email: string; link: string }[] = [];
  const picked = new Set<string>();
  let pasted = "", admin = "", domain = "", signIn = "";

  const ask = (cap: string, input: unknown = {}): Promise<Dyn> => c.ask(`coco.${cap}`, input).catch(() => null);
  const act = (cap: string, input: unknown = {}): Promise<Dyn> => c.act(`coco.${cap}`, input);
  const pre = (): "google.dwd" | "ms.consent" => (s?.provider === "microsoft" ? "ms.consent" : "google.dwd");
  const dirOf = (): string => (s?.provider === "microsoft" ? "ms" : "google");
  const step = (): string => (s?.connected ? "" : (s?.next ?? ""));

  async function read(): Promise<void> {
    may_ = may((await c.ask("settings.whoami").catch(() => null)) as Me | null, "connectors.manage");
    if (!may_) return c.redraw();
    const out = await ask("company.status");
    s = typeof out?.started === "boolean" ? (out as Status) : null;
    loaded = true;
    help = {};
    const at = step();
    if (s?.started && s.provider) {
      if (at === "access_key") help.script = await ask("company.script", { provider: s.provider });
      if (at === "access_allow" && s.provider === "google") help.scopes = (await ask("google.dwd.scopes"))?.scopes;
      if (at === "access_allow" && s.provider === "microsoft") {
        help.app = await ask("ms.consent.status");
        if (help.app?.configured) help.consent = await ask("ms.consent.link");
      }
      if (at === "access_limit") help.snippet = (await ask("ms.consent.policy_snippet"))?.snippet;
      if (at === "people" || s.connected) members = (await ask(`${pre()}.members`, { limit: 100 }))?.members ?? [];
    }
    c.redraw();
  }

  const change = (failed: string, work: () => Promise<unknown>): void => void b.run(failed, work, read);
  const start = (provider: Provider): void => change("That did not start.", async () => {
    signIn = ""; people = null; picked.clear(); invited = [];
    return act("company.start", { provider, data: want });
  });

  /** The key goes to the Vault once; the field is emptied before anything is sent. */
  function saveKey(provider: Provider): void {
    const text = pasted.trim();
    pasted = "";
    const problem = keyProblem(provider, text);
    if (problem) return b.say(problem);
    change("The key was not saved.", async () => {
      await keepSecret(c, "coco", { folder: "Company connections", name: KEY[provider].name, field: "key", value: text, ...(KEY[provider].days ? { rotateEveryDays: KEY[provider].days } : {}) });
      const out = await act("company.check");
      return out?.ok ? `${NAME[provider]} accepted the key.` : (out?.problem ?? out);
    });
  }

  function allowGoogle(): void {
    if (!admin.includes("@")) return b.say("Type the address of a Workspace admin.");
    change("Google did not accept it.", async () => {
      const out = await act("google.dwd.setup", { vaultItem: "#Google_DWD", adminEmail: admin.trim(), data: s?.data, hold: true, idempotencyKey: c.nonce() });
      return out?.configured ? "Google accepted it." : out;
    });
  }

  const addApp = (): void => change("The app was not connected.", async () => {
    const checked = await act("company.check");
    if (!checked?.tenantId) return checked?.problem ?? "The key could not be checked.";
    const name = domain.trim().toLowerCase();
    return act("ms.consent.setup", { vaultItem: "#Microsoft_App", tenantId: checked.tenantId, ...(name ? { domain: name } : {}), data: s?.data, hold: true, idempotencyKey: c.nonce() });
  });

  const verify = (input: unknown, ok: string): void => change("That was not checked.", async () => {
    const out = await act("ms.consent.verify", input);
    return out?.ok ? ok : (out?.detail || (out?.missingPermissions?.length ? `Not granted yet: ${out.missingPermissions.join(", ")}.` : out));
  });

  function choose(): string {
    const kinds = (["mail", "calendar", "files"] as const).map((k) => pw(`${k[0]!.toUpperCase()}${k.slice(1)}: ${want[k] ? "yes" : "no"}`, "coco-kind", b.id(k), "q")).join(" ");
    return L("Your team signs in with the work account, and their mail, calendar and files can come in.", "g") + L(`Bring in ${kinds}`)
      + L(`${btn("Set up Google Workspace", "coco-start", b.id("google"))} ${btn("Set up Microsoft 365", "coco-start", b.id("microsoft"))}`);
  }

  function panel(p: Provider): string {
    const at = step(), who = NAME[p];
    if (at === "access_key") {
      const sc = help.script;
      let out = sc?.script ? L(`The fast way: open ${link(sc.url, E(sc.shell ?? "the cloud shell"))}, paste the script, press Enter. ${pw("Copy script", "coco-copy", b.id("script"), "q")}`) : L("The setup script could not be read.", "g");
      out += L(`${p === "google" ? "Paste the contents of vyre-key.json" : "Paste the line the script printed"}: ${inp("coco-key", "", "", "password")} ${btn("Save and check", "coco-key")}`);
      return out + L("It goes straight to the Vault. It is never shown again, and no agent can read it.", "g");
    }
    if (at === "access_allow" && p === "google") {
      return L(`A super admin does this once. ${link("https://admin.google.com/ac/owl/domainwidedelegation", "Open Google Admin")}, press Add new, and copy these two in.`)
        + L(`${s?.clientId ? pw("Copy client ID", "coco-copy", b.id("client"), "q") : ""} ${help.scopes?.length ? pw("Copy scopes", "coco-copy", b.id("scopes"), "q") : ""}`)
        + L(`A Workspace admin's address: ${inp("coco-admin", "", admin)} ${btn("Check", "coco-allow")}`)
        + L("Google can take up to a day to apply this, usually minutes.", "g");
    }
    if (at === "access_allow") {
      if (!help.app?.configured) return L(`Your domain: ${inp("coco-domain", "yourfirm.com", domain)} ${btn("Continue", "coco-app")}`);
      return L(`Open this as an admin and press Accept. ${link(help.consent?.url, "Open the consent page")}`)
        + L(E((help.consent?.permissions ?? []).join(", ")), "g") + L(btn("Check", "coco-consent"));
    }
    if (at === "access_limit")
      return L("An Exchange admin runs this in Exchange Online PowerShell. It limits the app to your members' mailboxes.")
        + (help.snippet ? `<pre>${E(help.snippet)}</pre>` + L(pw("Copy", "coco-copy", b.id("snippet"), "q")) : "")
        + L(btn("I ran it", "coco-limit"));
    if (at === "signin_app" || at === "signin_require")
      return L(`${who} sign-in is set up on the Sign-in page. Come back here when it is on.`) + L(pw("Open Sign-in", "part", 'data-part="security"', "q"));
    if (at === "signin_try")
      return L("The Space owner signs in once, to prove it works and to bring in their own mail and calendar.")
        + L(`${btn(`Sign in with ${who} once`, "coco-try")} ${link(signIn, "Open the sign-in window")} ${pw("I signed in", "coco-again", "", "q")}`);
    if (at === "access_probe")
      return L(`Checks that ${who} answers. It reads nobody's content.`) + (s?.probeLine ? L(E(s.probeLine), "g") : "") + L(btn("Run the check", "coco-probe"));
    if (at === "people") return who_() + L(btn("This is everyone", "coco-done", "", "pri"));
    if (at === "confirm") {
      const n = s?.mapped ?? 0, left = s?.excluded?.length ?? 0;
      const what = (["mail", "calendar", "files"] as const).filter((k) => s?.data?.[k]).join(", ");
      return L(`${n} ${n === 1 ? "person gets" : "people get"} ${what} with nothing to sign in to.${left ? ` ${left} left out.` : ""}`)
        + (s?.probeLine ? L(E(s.probeLine), "g") : "") + who_() + L(btn("Connect", "coco-ask", b.id("connect"), "pri"))
        + b.confirm("connect", "Bring everyone included in?", "Connect", "connect");
    }
    return "";
  }

  /** Who is matched, who is left out, and who else in the directory can be invited. */
  function who_(): string {
    let out = members.length ? "" : L("Nobody is matched yet.", "g");
    out += members.map((m) => L(`${E(m.email)}${m.excluded ? ", left out" : ""} ${m.excluded ? pw("Include", "coco-include", b.id(m.email), "q") : pw("Leave out", "coco-ask", b.id(`x:${m.email}`), "q")}`)
      + b.confirm(`x:${m.email}`, `Leave out ${E(m.email)}? Their mail and calendar stop coming in.`, "Leave out", "exclude", m.email)).join("");
    if (!people) return out + L(pw("Show the directory", "coco-directory", "", "q"));
    const open = people.filter((x) => !x.userId && !x.suspended);
    out += open.length ? open.map((x) => L(`${E(x.name || x.email)} ${E(x.name ? x.email : "")} ${pw(picked.has(x.email) ? "Chosen" : "Choose", "coco-pick", b.id(x.email), "q")}`)).join("") : L("Everyone shown is already here.", "g");
    if (more) out += L(pw("More people", "coco-more", "", "q"));
    if (picked.size) out += L(btn(`Invite ${picked.size}`, "coco-ask", b.id("invite"))) + b.confirm("invite", `Make invitations for ${picked.size} ${picked.size === 1 ? "person" : "people"}?`, "Invite", "invite");
    return out + invited.map((v, i) => L(`${E(v.email)} is invited. ${pw("Copy their link", "coco-copy", b.id(`i:${i}`), "q")}`)).join("");
  }

  function connected(st: Status): string {
    let out = L(`${E(st.title ?? "")} is connected.${st.lastSweep ? ` ${E(st.lastSweep)}` : ""}`) + who_();
    out += L(`${pw("Show who read what", "coco-log", "", "q")} ${pw("Disconnect", "coco-ask", b.id("off"), "q")}`);
    out += b.confirm("off", "Disconnect? Every member's sync stops. What already came in stays with its owner.", "Disconnect", "off");
    if (!log) return out;
    return out + (log.length ? log.map((r) => L(`${E(c.fmtAt(r.at))}: ${E(r.who)}${r.onBehalf ? ` for ${E(r.onBehalf)}` : ""}, ${E(r.cap)}, ${E(r.mailbox)}`, "g")).join("") : L("Nothing read yet.", "g"));
  }

  const directory = (token: string): void => void b.run("The directory could not be read.", async () => {
    const out = await c.ask(`coco.${dirOf()}.directory.list`, token ? { pageToken: token } : {});
    people = [...(token ? (people ?? []) : []), ...(out?.people ?? [])];
    more = out?.nextPageToken ?? "";
    return "";
  }, async () => c.redraw());

  function invite(): void {
    if (picked.size > 100) return b.say("Choose at most 100 at a time.");
    change("Nobody was invited.", async () => {
      const out = await act(`${dirOf()}.directory.import`, { people: [...picked].map((email) => ({ email, role: "rol_member" })), idempotencyKey: c.nonce() });
      if (!out?.invited) return out;
      invited = out.invited; picked.clear();
      const skipped = (out.skipped ?? []).map((x: { email: string; reason: string }) => `${x.email}: ${x.reason}`).join(". ");
      return `${invited.length} invited.${skipped ? ` Skipped ${skipped}` : ""}`;
    });
  }

  function copy(what: string): void {
    const text = what === "script" ? help.script?.script : what === "client" ? s?.clientId : what === "scopes" ? help.scopes?.join(",")
      : what === "snippet" ? help.snippet : invited[Number(what.slice(2))]?.link;
    if (!text) return;
    void c.copy(text).then(() => b.say("Copied."), () => b.say("It could not be copied."));
  }

  const leave = (email: string, excluded: boolean): void => change("That was not changed.", () => act(`${pre()}.set_excluded`, { email, excluded }));

  return {
    load: read,
    html() {
      if (!may_ || !loaded) return "";
      let out = `<p class="vs-sub">Connect your company</p>`;
      if (!s) return out + L(`This could not be read. ${pw("Try again", "coco-again", "", "q")}`, "g");
      if (!s.started || !s.provider) return out + choose() + b.foot();
      const p = s.provider;
      if (s.connected) return out + connected(s) + b.foot();
      out += (s.steps ?? []).filter((x) => x.id !== "choose").map((x) => L(`${E(x.title)}${x.done ? ": done" : x.id === s?.next ? ": now" : x.optional ? ": optional" : ""}`, x.id === s?.next ? "" : "g")).join("");
      const other: Provider = p === "google" ? "microsoft" : "google";
      return out + panel(p) + L(pw(`Use ${NAME[other]} instead`, "coco-start", b.id(other), "q")) + b.foot();
    },
    press(name, arg) {
      if (!may_) return;
      if (name === "again") void read();
      else if (name === "keep") { b.calm(); c.redraw(); }
      else if (name === "ask") b.ask(arg);
      else if (name === "kind") { want = { ...want, [arg]: !want[arg as Kind] }; c.redraw(); }
      else if (name === "start" && (arg === "google" || arg === "microsoft")) { if (s?.data) want = s.data; start(arg); }
      else if (name === "copy") copy(arg);
      else if (name === "key" && s?.provider) saveKey(s.provider);
      else if (name === "allow") allowGoogle();
      else if (name === "app") addApp();
      else if (name === "consent") verify({}, "Consent is given.");
      else if (name === "limit") verify({ policyConfirmed: true }, "Noted. The limit is in place.");
      else if (name === "try") change("Sign-in could not be started.", async () => {
        const out = await act("identity.sso_link", { provider: s?.provider });
        signIn = out?.start ? `${s?.space ?? ""}${out.start}` : "";
        return signIn ? "Finish in the window that opens." : out;
      });
      else if (name === "probe") change("The check did not run.", async () => { const out = await act("company.probe"); return out?.line ?? out; });
      else if (name === "include") leave(arg, false);
      else if (name === "exclude") leave(arg, true);
      else if (name === "directory") directory("");
      else if (name === "more" && more) directory(more);
      else if (name === "pick") { if (!picked.delete(arg)) picked.add(arg); b.calm(); c.redraw(); }
      else if (name === "invite" && picked.size) invite();
      else if (name === "done") change("That was not saved.", () => act("company.people_done"));
      else if (name === "connect") change("It was not connected.", async () => { const out = await act("company.connect", { idempotencyKey: c.nonce() }); return typeof out?.connected === "number" ? "Connected. Inboxes and calendars fill within minutes." : out; });
      else if (name === "off") change("It was not disconnected.", () => act("company.disconnect"));
      else if (name === "log") void ask("company.access_log", { limit: 20 }).then((out) => { log = out?.entries ?? []; c.redraw(); });
    },
    input(key, v) {
      if (key === "key") pasted = v;
      else if (key === "admin") admin = v;
      else if (key === "domain") domain = v;
    },
  };
}

export const partCompanyConnect: OwnDef = { page: "members", prefix: "coco", make };
