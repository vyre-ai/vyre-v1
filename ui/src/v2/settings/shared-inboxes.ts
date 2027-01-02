// Shared inboxes (hello@, support@): what each is, whether mail is arriving, who sees it, and which addresses on the Space's domains feed it.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Box { id: string; address: string; title: string; privacy: "private" | "space" | "people"; state: string }
interface Health { mailboxId: string; state: string; problem?: { reason: string; fix: string } }
interface Route { id: string; domainId: string; localPart: string; mailboxId: string }
interface Domain { id: string; name: string }
const HEALTH: Record<string, string> = { ok: "Working.", late: "Running late.", failing: "Not working.", paused: "Paused." };
const SEEN: Record<string, string> = { private: "Only its owner sees it.", people: "Chosen people see it.", space: "Everyone here sees it." };
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });

export const mapsSharedInboxes: Maps = {
  get: { "sinbox.list": passing("mail.mailbox.list"), "sinbox.health": passing("mail.inbox.monitor"), "sinbox.routes": passing("mail.route.list"), "sinbox.domains": passing("mail.domain.list") },
  act: {
    "sinbox.create": { cap: "mail.mailbox.create" },
    "sinbox.privacy": { cap: "mail.mailbox.set_privacy" },
    "sinbox.pause": { cap: "mail.mailbox.pause" },
    "sinbox.resume": { cap: "mail.mailbox.resume" },
    "sinbox.disconnect": { cap: "mail.mailbox.disconnect" },
    "sinbox.route": { cap: "mail.route.set" },
    "sinbox.unroute": { cap: "mail.route.remove" },
  },
};

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  const b = makeBlock(c, "sinbox");
  // manages: change an inbox (the server still decides for each one); creates and routes are their own permissions
  let manages = false, creates = false, routing = false;
  let boxes: Box[] | null = null, health: Health[] = [], routes: Route[] = [], domains: Domain[] = [];
  let title = "", address = "", adding = "", local = "";

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => c.ask(q, i).catch(() => null);
    const me = (await soft("settings.whoami")) as Me | null;
    manages = may(me, "connectors.manage");
    creates = manages;
    routing = may(me, "comms.domains");
    const [list, seen] = await Promise.all([soft("sinbox.list", { scope: "all", kind: "shared" }), soft("sinbox.health", {})]);
    boxes = (list?.mailboxes ?? null) as Box[] | null;
    health = (seen?.inboxes ?? []) as Health[];
    if (routing) {
      const [r, d] = await Promise.all([soft("sinbox.routes", { limit: 100 }), soft("sinbox.domains", { limit: 100 })]);
      routes = (r?.routes ?? []) as Route[];
      domains = (d?.domains ?? []) as Domain[];
    }
    c.redraw();
  }

  const change = (failed: string, name: string, input: Record<string, unknown>) => b.run(failed, () => c.act(name, input), read);
  const domainName = (id: string): string => domains.find((d) => d.id === id)?.name ?? "a removed domain";

  function feeds(box: Box): string {
    if (!routing) return "";
    let out = "";
    for (const r of routes.filter((x) => x.mailboxId === box.id)) {
      const a = `${r.localPart}@${domainName(r.domainId)}`;
      out += L(`Gets mail for ${E(a)}. ${pw("Remove address", "sinbox-ask", b.id(`r:${r.id}`), "q")}`, "g");
      out += b.confirm(`r:${r.id}`, `Stop ${E(a)} arriving here?`, "Remove", "unroute", r.id);
    }
    if (!domains.length) return out;
    if (adding !== box.id) return out + L(pw("Add an address", "sinbox-adding", b.id(box.id), "q"));
    return out + L(`${inp("sinbox-local", "Before the @", local)} @ ${domains.map((d) => btn(E(d.name), "sinbox-route", b.id(d.id))).join(" ")}`);
  }

  function row(box: Box): string {
    const h = health.find((x) => x.mailboxId === box.id);
    const i = b.id(box.id);
    let out = L(`${E(box.title)}, ${E(box.address)}. ${HEALTH[h?.state ?? ""] ?? (box.state === "paused" ? "Paused." : "")} ${SEEN[box.privacy] ?? ""}`);
    if (h?.problem) out += L(`${E(h.problem.reason)} ${E(h.problem.fix)}`, "g");
    if (manages) {
      const share = box.privacy === "space" ? pw("Only chosen people", "sinbox-narrow", i, "q") : pw("Let everyone see it", "sinbox-ask", b.id(`s:${box.id}`), "q");
      out += L(`${share} ${box.state === "paused" ? pw("Resume", "sinbox-resume", i, "q") : pw("Pause", "sinbox-pause", i, "q")} ${pw("Disconnect", "sinbox-ask", b.id(`x:${box.id}`), "q")}`);
      out += b.confirm(`s:${box.id}`, `Let everyone here read ${E(box.address)}?`, "Let everyone", "widen", box.id);
      out += b.confirm(`x:${box.id}`, `Disconnect ${E(box.address)}? New mail stops arriving. Mail already filed to records stays.`, "Disconnect", "disconnect", box.id);
    }
    return out + feeds(box);
  }

  return {
    load: read,
    html() {
      const head = `<p class="vs-sub">Shared inboxes</p>`;
      if (!boxes) return manages ? head + L(`Inboxes could not be read. ${pw("Try again", "sinbox-again", "", "q")}`, "g") : "";
      if (!boxes.length && !creates) return "";
      let out = head + (boxes.length ? boxes.map(row).join("") : L("No shared inbox yet.", "g"));
      if (creates) out += L(`${inp("sinbox-title", "Name, like Support", title)} ${inp("sinbox-address", "Address, like support@yourfirm.com", address)} ${btn("Make inbox", "sinbox-create")}`);
      return out + b.foot();
    },
    press(name, arg) {
      if (name === "again") void read();
      else if (name === "keep") { b.calm(); c.redraw(); }
      else if (name === "ask") b.ask(arg);
      else if (name === "adding" && routing) { adding = arg; local = ""; b.calm(); c.redraw(); }
      else if (name === "unroute" && routing) {
        const r = routes.find((x) => x.id === arg);
        if (r) void change("The address was not removed.", "sinbox.unroute", { routeId: r.id, domainId: r.domainId });
      }
      else if (name === "route" && routing) {
        if (!local.trim()) return b.say("Type the part before the @ first.");
        const input = { domainId: arg, localPart: local.trim().toLowerCase(), mailboxId: adding, idempotencyKey: c.nonce() };
        adding = ""; local = "";
        void change("The address was not added.", "sinbox.route", input);
      }
      else if (name === "create" && creates) {
        if (!title.trim() || !address.includes("@")) return b.say("Give the inbox a name and an email address.");
        void b.run("The inbox was not made.", async () => {
          const out = await c.act("sinbox.create", { kind: "shared", title: title.trim(), address: address.trim().toLowerCase(), provider: "inbound_only", privacy: "space", idempotencyKey: c.nonce() });
          if (out?.mailbox) { title = ""; address = ""; }
          return out;
        }, read);
      }
      else if (!manages) return;
      else if (name === "widen") void change("That was not changed.", "sinbox.privacy", { mailboxId: arg, privacy: "space" });
      else if (name === "narrow") void change("That was not changed.", "sinbox.privacy", { mailboxId: arg, privacy: "people" });
      else if (name === "pause") void change("It was not paused.", "sinbox.pause", { mailboxId: arg });
      else if (name === "resume") void change("It was not resumed.", "sinbox.resume", { mailboxId: arg });
      else if (name === "disconnect") void change("It was not disconnected.", "sinbox.disconnect", { mailboxId: arg });
    },
    input(key, v) {
      if (key === "title") title = v;
      else if (key === "address") address = v;
      else if (key === "local") local = v;
    },
  };
}

export const partSharedInboxes: OwnDef = { page: "integrations", prefix: "sinbox", make };
