// Computers in Settings, for a real company: what is connected, adding one (a name, one line to paste, its fingerprint to compare), allow or deny, remove.
// The calls are the ones the older Machines page makes (network.*). Looking after each one is computers-care.ts. A person who may not list them sees only their own, or "".
import { makeComputerCare } from "./computers-care.ts";
import { addressKind, factsLine, joinCommand, peerServerCommand, phaseOf, validNickname } from "./computers-model.ts";
import type { ServerInfo, Sheet } from "./computers-model.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

type Computer = ServerInfo & { role: "space" | "compute" };
/** One computer of a Personal Space (network.peers): each holds a copy of the whole Space. */
type Peer = { peerId: string; name: string; kind: "computer" | "server"; self: boolean; online: boolean };

const POLL_MS = 3000;
// No license, or one that is over: a computer cannot join. A state not known asks for nothing; the server is the gate.
const lacksLicense = (l: unknown): boolean => l === "none" || l === "lapsed" || l === "free";
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const state = (s: Computer): string => (s.state === "down" ? "Offline" : s.state === "degraded" ? "Online, needs a look" : "Online");

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeComputers(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, nonce, now, later, open } = c;
  let list: Computer[] | null = null, read = false, licence: unknown = null, polling = false, removing = "", moving = "";
  let sheet: Sheet | null = null, busy = false, note = "";
  const care = makeComputerCare(c as Parameters<typeof makeComputerCare>[0]);
  // A Personal Space has no company server list: its computers copy it whole, and a server among them keeps the Chief of Staff on.
  let personal = false, peers: Peer[] | null = null, had = new Set<string>();

  async function load(): Promise<void> {
    personal = (await ask("session.space"))?.kind === "personal";
    const [servers, lic] = await Promise.all([ask(personal ? "settings.peers" : "settings.computers"), ask("settings.license"), care.load()]);
    peers = personal && Array.isArray(servers?.computers) ? servers.computers : null;
    list = Array.isArray(servers?.servers) ? servers.servers.map((s: Dyn) => ({ ...s, enrollment: s.enrollment ?? "approved" })) : null;
    licence = lic?.state;
    read = true;
    redraw();
    poll();
  }

  /** While a line waits to be pasted, look again every few seconds. One chain at a time. */
  function poll(): void {
    if (polling || !sheet?.code || sheet.approved || (personal && joined()) || c.still()) return;
    polling = true;
    later(() => { polling = false; void load(); }, POLL_MS);
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await go(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await load();
  }

  function adding(s: Sheet): string {
    if (lacksLicense(licence)) return L("To add a computer, this workspace needs a license.") + L(pw("Close", "sv-close", "", "q"));
    const { phase, arrived } = phaseOf(s, list ?? []);
    if (phase === "name") {
      return L("Any Linux computer or Mac that stays on. A small cloud server works.", "g") + L(`Its name: ${inp("svname", "office-box", s.nickname)}`)
        + L(`${btn(busy ? "Making" : "Get the command", "sv-make", "", "pri")} ${pw("Cancel", "sv-close", "", "q")}`);
    }
    if (phase === "compare" && arrived) {
      return L(`${E(arrived.name)} asks to join. Allow it only if it printed this same fingerprint: <code class="vs-code">${E(arrived.fingerprint ?? "")}</code>`)
        + L(`${btn(busy ? "Allowing" : "Allow", "sv-allow", `data-id="${E(arrived.serverId)}"`, "pri")} ${pw("Don't allow", "sv-deny", `data-id="${E(arrived.serverId)}"`, "q")}`);
    }
    if (phase === "done") return L(`${E(arrived?.name ?? "The computer")} is connected.`) + L(pw("Done", "sv-close"));
    const reach = addressKind(s.address);
    if (reach === "none" || reach === "loopback") return L("This workspace has no address another computer can reach. Set up a phone address first, then add the computer.") + L(pw("Close", "sv-close", "", "q"));
    const command = joinCommand(s.address!, s.code!);
    const left = Math.max(0, Math.ceil(((s.expiresAt ?? 0) - now()) / 60000));
    return L("Paste this on the computer you are adding:") + L(`<code class="vs-code">${E(command)}</code>`)
      + L(`${pw(c.copied("svcmd") ? "Copied" : "Copy", "copy", `data-k="svcmd" data-txt="${E(command)}"`)}`)
      + (reach === "lan" ? L("It works only while both are on the same network.", "g") : "")
      + L(left ? `Waiting for it. The command works once, for ${left} more minute${left === 1 ? "" : "s"}.` : "The command ran out.", "g")
      + L(left ? pw("Cancel", "sv-close", "", "q") : `${pw("Make a new one", "sv-add")} ${pw("Cancel", "sv-close", "", "q")}`);
  }

  function row(s: Computer): string {
    const facts = factsLine(s.facts);
    if (s.enrollment === "pending") {
      return L(`${E(s.name)} asks to join. Its fingerprint is <code class="vs-code">${E(s.fingerprint ?? "")}</code> ${btn("Allow", "sv-allow", `data-id="${E(s.serverId)}"`, "pri")} ${pw("Don't allow", "sv-deny", `data-id="${E(s.serverId)}"`, "q")}`);
    }
    const head = `<b>${E(care.title(s, s.name))}</b>${s.role === "space" ? ", the main computer" : ""}. ${state(s)}.${facts ? ` ${E(facts)}.` : ""}`;
    if (s.role === "space") return L(head) + care.under(s);
    if (removing === s.serverId) return L(`${head} Removing it ends its access at once. ${pw("Remove it", "sv-removego", `data-id="${E(s.serverId)}"`)} ${pw("Cancel", "sv-removex", "", "q")}`);
    const line = L(`${head} ${pw("Make this the main computer", "sv-move", `data-id="${E(s.serverId)}"`, moving === s.serverId ? "on" : "")} ${pw("Remove", "sv-remove", `data-id="${E(s.serverId)}"`, "q")}`) + care.under(s);
    return moving === s.serverId ? line + `<div class="vs-d">${moveSteps(s)}</div>` : line;
  }

  /** The move stops the home and starts it elsewhere, so it is typed on the home itself: nothing here can press it for you. */
  function moveSteps(s: Computer): string {
    const name = care.title(s, s.name);
    const command = "vyre-server move root@its-address";
    return L(`Your chats, files, records and keys move to ${E(name)}. Vyre is away while they copy. This computer keeps everything, and nothing on it is deleted.`, "g")
      + L(`First install Vyre Server on ${E(name)}, the same version and address settings as here. Then paste this in the main computer's Terminal, with the other computer's address:`)
      + L(`<code class="vs-code">${E(command)}</code>`)
      + L(pw(c.copied("mvcmd") ? "Copied" : "Copy", "copy", `data-k="mvcmd" data-txt="${E(command)}"`))
      + L("It asks before anything stops, and again before keeping the new one.", "g")
      + L(pw("Close", "sv-movex", "", "q"));
  }

  const joined = (): Peer | undefined => peers?.find((p) => p.kind === "server" && !had.has(p.peerId));

  function addingPeer(s: Sheet): string {
    if (lacksLicense(licence)) return L("To add a server, this workspace needs a license.") + L(pw("Close", "sv-close", "", "q"));
    const gives = "The server gets a copy of your whole Personal Space, chats included, and stays in step with it. Add only a server that is yours.";
    if (!s.code) {
      return L(`A Linux server or Mac that stays on. A small cloud server works. ${gives}`, "g") + L(`Its name: ${inp("svname", "home-server", s.nickname)}`)
        + L(`${btn(busy ? "Making" : "Get the command", "sv-make", "", "pri")} ${pw("Cancel", "sv-close", "", "q")}`);
    }
    const added = joined();
    if (added) return L(`${E(added.name)} is connected. Your Chief of Staff now keeps going while your computers sleep.`) + L(pw("Done", "sv-close"));
    const command = peerServerCommand(s.code);
    const left = Math.max(0, Math.ceil(((s.expiresAt ?? 0) - now()) / 60000));
    return L("Paste this on your server:") + L(`<code class="vs-code">${E(command)}</code>`)
      + L(pw(c.copied("svcmd") ? "Copied" : "Copy", "copy", `data-k="svcmd" data-txt="${E(command)}"`)) + L(gives, "g")
      + L(left ? `Waiting for it. The command works once, for ${left} more minute${left === 1 ? "" : "s"}.` : "The command ran out.", "g")
      + L(left ? pw("Cancel", "sv-close", "", "q") : `${pw("Make a new one", "sv-add")} ${pw("Cancel", "sv-close", "", "q")}`);
  }

  function peerHtml(): string {
    if (!peers) return "";
    const servers = peers.filter((p) => p.kind === "server");
    const up = servers.find((p) => p.online);
    let h = L(up ? `Your Chief of Staff is always on: ${E(up.name)} keeps it going while your computers sleep.`
      : servers[0] ? `${E(servers[0].name)} is offline. Until it is back, your Chief of Staff works only while one of your computers is awake.`
      : "Add a server that stays on, and your Chief of Staff keeps going while your computers sleep.");
    if (peers.length > 1) h += peers.map((p) => {
      const head = `<b>${E(p.name)}</b>${p.self ? ", this computer" : p.kind === "server" ? ", server" : ""}. ${p.online ? "Online" : "Offline"}.`;
      if (p.self) return L(head);
      if (removing === p.peerId) return L(`${head} Removing it ends its access at once. It keeps the copy it already has. ${pw("Remove it", "sv-removego", `data-id="${E(p.peerId)}"`)} ${pw("Cancel", "sv-removex", "", "q")}`);
      return L(`${head} ${pw("Remove", "sv-remove", `data-id="${E(p.peerId)}"`, "q")}`);
    }).join("");
    h += sheet ? `<div class="vs-d">${addingPeer(sheet)}</div>` : L(pw("Add a server", "sv-add"), "g");
    return note ? h + L(E(note)) : h;
  }

  /** The computers part of the page, or "" when this person may not see it. */
  function html(): string {
    if (!read) return L("Reading the computers.", "g");
    if (personal) return peerHtml() + care.rest([], "Looking after them");
    if (!list) return care.rest([], "Your computers");
    // the one being added is shown in its own steps below, not twice
    const inSheet = sheet ? phaseOf(sheet, list).arrived?.serverId : null;
    let h = list.filter((s) => s.serverId !== inSheet).map(row).join("") || L("No computer is connected yet.", "g");
    h += care.rest(list, "Other computers");
    h += sheet ? `<div class="vs-d">${adding(sheet)}</div>` : L(pw("Add a computer", "sv-add"), "g");
    h += L(`Internet address your agents go out through: ${pw("set it in Compute Manager", "sv-internet", "", "q")}.`);
    if (note) h += L(E(note));
    return h;
  }

  function make(): void {
    const s = sheet;
    if (!s) return;
    const nickname = s.nickname.trim();
    if (!validNickname(nickname)) { note = "Give it a short name: letters, digits, spaces or dashes."; return; }
    had = new Set(peers?.map((p) => p.peerId));
    void run("No command was made.", async () => {
      const got = await act(personal ? "settings.peer-code" : "settings.computer-code", { nickname, idempotencyKey: nonce() });
      if (sheet) sheet = { ...sheet, nickname, code: String(got?.code ?? ""), expiresAt: Number(got?.expiresAt ?? 0), address: got?.address ?? null };
    });
  }

  /** Whether this page adds computers itself; when not, it keeps the line to the older one. */
  const adds = (): boolean => (personal ? !!peers : !!list);

  /** A press on a thing of this part (data-a starts "sv-", given without it). */
  function press(name: string, id: string): void {
    if (name.startsWith("care-")) { care.press(name.slice(5), id); return; }
    if (name === "internet") { open({ kind: "computers", view: "internet" }); return; }
    if (busy) return;
    if (name === "add") { note = ""; sheet = { nickname: "", code: null, expiresAt: null, address: null, serverId: null, approved: false }; }
    else if (name === "close") { note = ""; sheet = null; void load(); }
    else if (name === "make") make();
    else if (name === "allow") void run("Not allowed yet.", async () => { await act("settings.computer-allow", { serverId: id }); if (sheet?.code) sheet = { ...sheet, approved: true, serverId: id }; });
    else if (name === "deny") void run("Not refused.", async () => { await act("settings.computer-deny", { serverId: id }); if (sheet?.code) sheet = null; });
    else if (name === "remove") removing = id;
    else if (name === "removex") removing = "";
    else if (name === "move") moving = moving === id ? "" : id;
    else if (name === "movex") moving = "";
    else if (name === "removego") void run("Not removed.", async () => { if (personal) await act("settings.peer-remove", { peerId: id }); else await act("settings.computer-remove", { serverId: id }); removing = ""; });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => { care.input(key, value); if (key === "svname" && sheet) sheet = { ...sheet, nickname: value }; };

  return { load, html, adds, press, input };
}
