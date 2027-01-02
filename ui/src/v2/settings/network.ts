// Network in Settings: the address and how devices reach it, its certificate, an own domain, recent changes, the ways to connect,
// the public addresses, and the services on this server that AI tools and automations may reach. The computers themselves are on
// the Computers page. A person who may not manage the network gets one plain line and no control.
import { dateIn, deviceZone, partsIn } from "../../../../lib/zones.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { refused } from "./refused.ts";

const read_ = (cap: string): LiveMap => ({ cap, input: () => ({}) });
export const networkMaps: LiveMaps = {
  get: {
    "settings.net-status": read_("network.status"),
    "settings.net-endpoints": read_("network.endpoints"),
    "settings.net-hosts": read_("network.public_hostnames"),
    "settings.net-services": read_("network.local_services"),
    "settings.net-reachable": read_("network.ingress_check"),
  },
  act: {
    "settings.net-domain": { cap: "network.domain_set" },
    "settings.net-mode": { cap: "network.relay_set" },
    "settings.net-renew": { cap: "network.certificate_renew" },
    "settings.net-service-add": { cap: "network.local_service_add" },
    "settings.net-service-remove": { cap: "network.local_service_remove" },
  },
};

interface Command { kind: string; target: string; state: string; at: number; detail?: string }
interface Status { address: string; mode: string; certificate: { host: string; expiresAt?: number; state: string }; publicIngress: boolean; commands: Command[] }
interface Endpoint { kind: string; url: string; health: string; rttMs?: number }
interface Host { host: string; kind: string; certificate: string }
interface Service { serviceId: string; address: string; label?: string }
interface Record_ { type: string; name: string; value: string }

const STATE: Record<string, string> = { healthy: "fine", degraded: "needs attention", down: "not working" };
const ENDPOINT: Record<string, string> = { direct: "Direct", relay: "Relay", tunnel: "Tunnel" };
const HOST: Record<string, string> = { app: "App", console: "Admin pages", site: "Website", form: "Form", booking: "Booking page", hook: "Webhook" };
const DONE: Record<string, string> = { pending: "waiting", applied: "done", failed: "failed" };
const word = (table: Record<string, string>, key: string): string => (Object.hasOwn(table, key) ? table[key]! : E(key));
const day = (at: number): string => { const zone = deviceZone(); return `${dateIn(at, zone)} ${partsIn(at, zone).year}`; };
const name = (s: Service): string => s.label || s.address;

/** A phone address is asked for with its words as data; only the chosen name is worth saying. */
const claimed = (target: string): string => {
  try { const n = (JSON.parse(target) as { name?: unknown }).name; return typeof n === "string" ? n : ""; } catch { return ""; }
};

function change(c: Command): string {
  const what = c.kind === "phone_claim" ? `Make an address for your iPhone ${E(claimed(c.target))}`.trim()
    : c.kind === "phone_release" ? `Give up the iPhone address ${E(c.target)}`.trim()
    : c.kind === "reconnect" ? "Reconnect a server"
    : c.kind === "set_domain" ? `Change address to ${E(c.target)}`
    : c.kind === "set_mode" ? `Change connection to ${c.target === "relay" ? "the relay" : "your own domain"}`
    : c.kind === "renew" ? `Renew the certificate for ${E(c.target)}`
    : `${E(c.kind)} ${E(c.target)}`;
  return `${what}: ${word(DONE, c.state)}.${c.detail ? ` ${E(c.detail)}` : ""} ${day(c.at)}`;
}

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeNetwork(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let status: Status | null = null, endpoints: Endpoint[] | null = null, hosts: Host[] | null = null, services: Service[] | null = null;
  let read = false, barred = false;
  const f = {
    open: "" as "" | "mode" | "domain" | "remove", id: "", busy: false,
    note: "", at: "" as "addr" | "svc", domain: "", addr: "", label: "", records: [] as Record_[],
  };

  const list = async <T>(q: string, key: string): Promise<T[] | null> => {
    const v = await ask(q);
    return v && Array.isArray(v[key]) ? (v[key] as T[]) : null;
  };

  async function load(): Promise<void> {
    const [who, s, e, h, l] = await Promise.all([
      ask("settings.whoami"), ask("settings.net-status"),
      list<Endpoint>("settings.net-endpoints", "endpoints"), list<Host>("settings.net-hosts", "hosts"), list<Service>("settings.net-services", "services"),
    ]);
    status = s && typeof s.address === "string" && s.certificate && Array.isArray(s.commands) ? (s as Status) : null;
    endpoints = e; hosts = h; services = l;
    barred = !status && Array.isArray(who?.permissions) && !who.permissions.includes("server.network");
    read = true;
    redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why, and an action that waits says so. */
  async function run(at: "addr" | "svc", failed: string, go: () => Promise<string>, reload = true): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; f.at = at; redraw();
    try { f.note = await go(); f.open = ""; } catch (e) { f.note = refused(failed, e); }
    f.busy = false;
    if (reload) await load(); else redraw();
  }

  const note = (at: "addr" | "svc"): string => (f.note && f.at === at ? L(E(f.note)) : "");
  const confirm = (line: string, words: string, yes: string): string =>
    `<div class="vs-d">${L(line)}${L(`${btn(f.busy ? "Working" : words, yes, "", "pri")} ${pw("Cancel", "nw-cancel", "", "q")}`)}</div>`;
  const failedLine = (line: string): string => L(`${line} ${pw("Try again", "nw-retry")}`);

  function address(): string {
    const s = status;
    if (!s) return failedLine("The address could not be loaded.");
    const relay = s.mode === "relay", cert = s.certificate;
    let h = s.address
      ? L(`Address: ${E(s.address)}. ${relay ? "Through the relay" : "Reached directly"}. Outside access is ${s.publicIngress ? "on" : "off"}.`)
      : L("The server has not reported its address yet.");
    // plain http has no certificate to show or renew
    if (cert.host && !cert.host.startsWith("http://")) {
      h += L(`Certificate for ${E(cert.host)}: ${word(STATE, cert.state)}${cert.expiresAt === undefined ? "" : `, good until ${day(cert.expiresAt)}`}. ${pw("Renew certificate", "nw-renew", "", "q")}`);
    }
    if (f.open === "mode") h += confirm(`Switch this Space ${relay ? "to your own domain" : "to the relay"}? Active connections may reconnect.`, "Yes, switch", "nw-mode-yes");
    else h += L(`${pw(relay ? "Use your own domain" : "Use the relay", "nw-mode")} ${pw("Check outside access", "nw-reach", "", "q")}`);
    h += L(`Own domain: ${inp("nwdomain", "space.example.com", f.domain)} ${f.open === "domain" ? "" : pw("Set domain", "nw-domain")}`);
    if (f.open === "domain") h += confirm(`Change the address of this Space to ${E(f.domain.trim())}? Active connections may reconnect.`, "Yes, change it", "nw-domain-yes");
    h += note("addr");
    if (f.records.length) h += f.records.map((r) => L(`${E(r.type)} ${E(r.name)} ${E(r.value)}`)).join("");
    h += L("<b>Recent changes</b>");
    h += s.commands.length ? s.commands.map((x) => L(change(x))).join("") : L("No changes yet.", "g");
    if (s.commands.some((x) => x.state === "pending")) h += L(`A change is waiting. ${pw("Check again", "nw-retry")}`, "g");
    return h;
  }

  function ways(): string {
    let h = L("<b>Ways to connect</b>");
    if (!endpoints) h += failedLine("Ways to connect could not be loaded.");
    else if (!endpoints.length) h += L("No ways to connect reported.", "g");
    else h += endpoints.map((e) => L(`${word(ENDPOINT, e.kind)}: ${E(e.url)}, ${word(STATE, e.health)}${typeof e.rttMs === "number" ? `, ${e.rttMs} ms` : ""}.`)).join("");
    h += L("<b>Public addresses</b>");
    if (!hosts) h += failedLine("Public addresses could not be loaded.");
    else if (!hosts.length) h += L("No public addresses reported.", "g");
    else h += hosts.map((x) => L(`${word(HOST, x.kind)}: ${E(x.host)}, certificate ${word(STATE, x.certificate)}.`)).join("");
    return h;
  }

  function local(): string {
    let h = L("<b>Services on this server</b>");
    h += L("Apps that run on the same computer as this server, such as a document studio. Allow one here and AI tools and automations can call it. Only what is listed can be reached. Keep its access key in the Vault.", "g");
    if (!services) return h + failedLine("Services could not be loaded.") + note("svc");
    if (!services.length) h += L("No services allowed yet.", "g");
    for (const s of services) {
      h += L(`${s.label ? `${E(s.label)}: ` : ""}${E(s.address)} ${pw("Remove", "nw-remove", `data-id="${E(s.serviceId)}"`, "q")}`);
      if (f.open === "remove" && f.id === s.serviceId) h += confirm(`Stop allowing ${E(name(s))}? Anything that uses it stops working.`, "Yes, remove it", "nw-remove-yes");
    }
    h += L(`Address: ${inp("nwaddr", "http://host.docker.internal:4460", f.addr)}`);
    h += L("Include the port. Add a path to allow only part of it.", "g");
    h += L(`Name, if you want one: ${inp("nwlabel", "Document Studio", f.label)} ${btn("Allow", "nw-add")}`);
    return h + note("svc");
  }

  /** The whole part. */
  function html(): string {
    if (!read) return L("Reading the network.", "g");
    if (barred) return L("An owner or admin looks after the network.");
    return address() + ways() + local();
  }

  const say = (at: "addr" | "svc", words: string): void => { f.at = at; f.note = words; };

  function setDomain(): void {
    const domain = f.domain.trim();
    void run("addr", "Domain not changed.", async () => {
      f.records = [];
      const out = await act("settings.net-domain", { domain });
      const waits = held(out);
      if (waits) return waits;
      if (out?.dnsOk) return "DNS is right. The change has been asked for. It shows under recent changes.";
      f.records = Array.isArray(out?.records) ? out.records : [];
      return f.records.length ? "DNS is not right yet. Add these records where your domain is managed, then check again." : "The server did not give DNS instructions. Check the domain with your server operator.";
    });
  }

  function add(): void {
    const address = f.addr.trim(), label = f.label.trim();
    if (!address) return say("svc", "Type an address first.");
    void run("svc", "Not added.", async () => {
      const out = await act("settings.net-service-add", label ? { address, label } : { address });
      const waits = held(out);
      if (waits) return waits;
      f.addr = ""; f.label = "";
      const who = out?.service ? name(out.service) : label || address;
      return out?.added === false ? `${who} was already allowed.` : `${who} is allowed.`;
    });
  }

  /** A press on a thing of this part (data-a starts "nw-", given without it). */
  function press(what: string, id: string): void {
    if (f.busy) return;
    if (what === "retry") { read = false; f.note = ""; void load(); }
    else if (what === "cancel") Object.assign(f, { open: "", note: "" });
    else if (what === "mode" && status) Object.assign(f, { open: "mode", note: "" });
    else if (what === "mode-yes" && status) {
      const mode = status.mode === "relay" ? "own_domain" : "relay";
      void run("addr", "Not switched.", async () => held(await act("settings.net-mode", { mode })) ?? "Change asked for. It shows under recent changes.");
    }
    else if (what === "renew" && status) {
      const host = status.certificate.host;
      void run("addr", "Not renewed.", async () => held(await act("settings.net-renew", { host })) ?? "Renewal asked for.");
    }
    else if (what === "reach") {
      void run("addr", "Outside access could not be checked.", async () => {
        const v = await ask("settings.net-reachable");
        if (!v || typeof v.reachable !== "boolean") throw new Error();
        const found = v.reachable ? "Forms and webhooks can reach this Space from outside." : "Forms and webhooks cannot reach this Space from outside.";
        return v.detail && v.detail !== found ? `${found} ${v.detail}` : found;
      }, false);
    }
    else if (what === "domain") {
      if (!f.domain.trim()) say("addr", "Type a domain name first.");
      else Object.assign(f, { open: "domain", note: "" });
    }
    else if (what === "domain-yes") setDomain();
    else if (what === "add") add();
    else if (what === "remove") Object.assign(f, { open: "remove", id, note: "" });
    else if (what === "remove-yes") {
      const serviceId = f.id;
      void run("svc", "Not removed.", async () => held(await act("settings.net-service-remove", { serviceId })) ?? "Removed.");
    }
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => {
    if (key === "nwdomain") {
      f.domain = value; f.records = [];
      if (f.open === "domain") { f.open = ""; redraw(); }
    }
    else if (key === "nwaddr") f.addr = value;
    else if (key === "nwlabel") f.label = value;
  };

  return { load, html, press, input };
}
