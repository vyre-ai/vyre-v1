// Setting up the Space's email: the domains it sends from and their DNS records, its own mail server, and a test send. For whoever manages sending domains.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import { esc as E } from "./esc.ts";
import { keepSecret, secretMaps } from "./keep-secret.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Domain { id: string; name: string; provider: string; verified: boolean; isDefault: boolean }
interface Dns { purpose: string; type: string; name: string; value: string; state: string }
interface Setup {
  provider: string; smtp: { configured: boolean; host?: string; port?: number; security?: string; username?: string; state: string; detail?: string };
  domains: Domain[]; next: string; ready: boolean;
}
const SENDER: Record<string, string> = { resend: "Resend", mailgun: "Mailgun", smtp: "your own mail server" };
const FOUND: Record<string, string> = { pass: "found", fail: "wrong", pending: "not seen yet" };
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });
const secrets = secretMaps("mailset");

export const mapsEmailSetup: Maps = {
  get: { "mailset.status": passing("mail.setup.status"), "mailset.domain": passing("mail.domain.get"), ...secrets.get },
  act: {
    "mailset.add": { cap: "mail.domain.add" },
    "mailset.check": { cap: "mail.domain.check" },
    "mailset.default": { cap: "mail.domain.set_default" },
    "mailset.remove": { cap: "mail.domain.remove" },
    "mailset.smtp": { cap: "mail.smtp.set" },
    "mailset.verify": { cap: "mail.smtp.verify" },
    "mailset.sender": { cap: "settings.set_space" },
    "mailset.test": { cap: "mail.setup.test_send" },
    ...secrets.act,
  },
};

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  const b = makeBlock(c, "mailset");
  let may_ = false, rules = false, failed = false, loaded = false;
  let s: Setup | null = null;
  let open: { id: string; records: Dns[] } | null = null;
  let domain = "", to = "", server = false;
  let form: Record<string, string> = {};

  async function read(): Promise<void> {
    const me = (await c.ask("settings.whoami").catch(() => null)) as Me | null;
    may_ = may(me, "comms.domains");
    rules = may(me, "policy.manage");
    if (may_) {
      const out = await c.ask("mailset.status").catch(() => null);
      failed = !out?.domains;
      s = failed ? null : (out as Setup);
      loaded = true;
    }
    c.redraw();
  }

  const records = (name: string, id: string, failedWords: string) =>
    b.run(failedWords, async () => {
      const out = name === "mailset.domain" ? await c.ask(name, { domainId: id }) : await c.act(name, { domainId: id });
      open = { id, records: (out?.records ?? []) as Dns[] };
      return out?.records ? "" : undefined;
    }, read);

  function add(provider: string): void {
    if (!domain.trim()) return b.say("Type the domain first.");
    void b.run("The domain was not added.", async () => {
      const out = await c.act("mailset.add", { name: domain.trim().toLowerCase(), provider, idempotencyKey: c.nonce() });
      if (out?.domain) { open = { id: out.domain.id, records: out.records ?? [] }; domain = ""; }
      return out;
    }, read);
  }

  /** The password goes to the Vault and the field is emptied whether or not the save works. */
  function saveServer(): void {
    const value = (k: string) => (form[k] ?? "").trim();
    const host = value("host") || s?.smtp.host || "", port = Number(value("port") || s?.smtp.port || 587);
    const username = value("username") || s?.smtp.username || "", password = form["password"] ?? "";
    if (!host || !username || !password) return b.say("Give the server, the user name and the password.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) return b.say("The port is a number, usually 587 or 465.");
    delete form["password"];
    void b.run("The server was not saved.", async () => {
      const passwordHandle = await keepSecret(c, "mailset", { folder: "Email", name: "Smtp_Password", field: "password", value: password, spaceOnly: true });
      const out = await c.act("mailset.smtp", { host, port, security: value("security") || s?.smtp.security || (port === 465 ? "tls" : "starttls"), username, passwordHandle });
      server = false; form = {};
      return out;
    }, read);
  }

  function dns(d: Domain): string {
    if (open?.id !== d.id) return "";
    if (!open.records.length) return L("No DNS records to add.", "g");
    return L("Add these where the domain's DNS is managed, then check again.", "g") + open.records.map((r, i) =>
      L(`${E(r.type)} ${E(r.name)}: ${E(r.value)} (${E(r.purpose)}, ${FOUND[r.state] ?? E(r.state)}) ${pw("Copy value", "mailset-copy", b.id(String(i)), "q")}`)).join("");
  }

  function row(d: Domain): string {
    const i = b.id(d.id);
    let out = L(`${E(d.name)}, ${SENDER[d.provider] ?? E(d.provider)}. ${d.verified ? "Verified" : "Not verified yet"}.${d.isDefault ? " Used by default." : ""} ${pw("DNS records", "mailset-records", i, "q")} ${pw("Check again", "mailset-check", i, "q")}${d.isDefault ? "" : ` ${pw("Make default", "mailset-default", i, "q")}`} ${pw("Remove", "mailset-ask", b.id(`d:${d.id}`), "q")}`);
    out += b.confirm(`d:${d.id}`, `Remove ${E(d.name)}? Email can no longer be sent from it.`, "Remove", "remove", d.id);
    return out + dns(d);
  }

  function smtp(setup: Setup): string {
    const m = setup.smtp;
    let out = L(m.configured ? `Your own mail server: ${E(m.host ?? "")}${m.port ? `:${E(String(m.port))}` : ""}. ${m.state === "ok" ? "The last test worked." : m.state === "failed" ? `The last test failed. ${E(m.detail ?? "")}` : "Not tested yet."}` : "No mail server of your own is set up.");
    out += L(`${pw(m.configured ? "Change it" : "Set one up", "mailset-server", "", "q")}${m.configured ? ` ${pw("Test it", "mailset-verify", "", "q")}` : ""}${m.configured && rules && setup.provider !== "smtp" ? ` ${pw("Send email through it", "mailset-use", "", "q")}` : ""}`);
    if (!server) return out;
    const field = (k: string, label: string, saved: string, type?: string) => L(`${label}: ${inp(`mailset-${k}`, "", form[k] ?? saved, type)}`);
    out += field("host", "Server", m.host ?? "") + field("port", "Port", m.port ? String(m.port) : "587") + field("username", "User name", m.username ?? "") + field("password", "Password", "", "password");
    return out + L(`${btn("Save server", "mailset-save")} ${pw("Cancel", "mailset-server", "", "q")}`);
  }

  return {
    load: read,
    html() {
      if (!may_ || !loaded) return "";
      const head = `<p class="vs-sub">Email setup</p>`;
      if (!s) return head + L(`Email setup could not be read. ${pw("Try again", "mailset-again", "", "q")}`, "g");
      let out = head + L(E(s.next), "g");
      out += s.domains.length ? s.domains.map(row).join("") : L("No sending domain yet.", "g");
      out += L(`${inp("mailset-domain", "Domain, like mail.yourfirm.com", domain)} ${btn("Add domain", "mailset-add")}`);
      out += smtp(s);
      out += L(`${inp("mailset-to", "Your email address", to)} ${btn("Send a test email", "mailset-ask", b.id("test"))}`);
      out += b.confirm("test", `Send a test email to ${E(to.trim())}?`, "Send", "test");
      return out + b.foot();
    },
    press(name, arg) {
      if (!may_) return;
      if (name === "again") void read();
      else if (name === "keep") { b.calm(); c.redraw(); }
      else if (name === "ask") { if (arg === "test" && !to.includes("@")) b.say("Type an email address first."); else b.ask(arg); }
      else if (name === "add" && s) add(s.provider);
      else if (name === "records") void records("mailset.domain", arg, "The records could not be read.");
      else if (name === "check") void records("mailset.check", arg, "The domain was not checked.");
      else if (name === "default") void b.run("That was not changed.", () => c.act("mailset.default", { domainId: arg }), read);
      else if (name === "remove") void b.run("The domain was not removed.", () => c.act("mailset.remove", { domainId: arg }), read);
      else if (name === "copy") void c.copy(open?.records[Number(arg)]?.value ?? "").then(() => b.say("Copied."), () => b.say("It could not be copied. Select it and copy."));
      else if (name === "server") { server = !server; form = {}; b.calm(); c.redraw(); }
      else if (name === "save") saveServer();
      else if (name === "verify") void b.run("The server was not tested.", async () => { const out = await c.act("mailset.verify", {}); return typeof out?.message === "string" ? out.message : out; }, read);
      else if (name === "use" && rules) void b.run("That was not changed.", () => c.act("mailset.sender", { key: "mail.provider", value: "smtp" }), read);
      else if (name === "test") void b.run("The test was not sent.", async () => {
        const out = await c.act("mailset.test", { to: to.trim(), idempotencyKey: c.nonce() });
        if (out?.status === "suppressed") return "Not sent: that address is on the do-not-contact list.";
        return out?.status === "sent" ? "Sent. Look in that mailbox." : out;
      }, read);
    },
    input(key, v) {
      if (key === "domain") domain = v;
      else if (key === "to") { to = v; b.calm(); }
      else form[key] = v;
    },
  };
}

export const partEmailSetup: OwnDef = { page: "integrations", prefix: "mailset", make };
