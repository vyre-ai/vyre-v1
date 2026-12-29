// Computers in Settings, for a real company: what is connected, adding one (a name, one line to paste, its fingerprint to compare), allow or deny, remove.
// The calls are the ones the older Machines page makes (network.*). A person who may not list computers gets "" and the page keeps its old line.
import { addressKind, factsLine, joinCommand, phaseOf, validNickname } from "./computers-model.ts";
import type { ServerInfo, Sheet } from "./computers-model.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

type Computer = ServerInfo & { role: "space" | "compute" };

const POLL_MS = 3000;
// No license, or one that is over: a computer cannot join. A state not known asks for nothing; the server is the gate.
const lacksLicense = (l: unknown): boolean => l === "none" || l === "lapsed" || l === "free";
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const state = (s: Computer): string => (s.state === "down" ? "Offline" : s.state === "degraded" ? "Online, needs a look" : "Online");

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeComputers(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, nonce, now, later } = c;
  let list: Computer[] | null = null, read = false, licence: unknown = null, polling = false, removing = "";
  let sheet: Sheet | null = null, busy = false, note = "";

  async function load(): Promise<void> {
    const [servers, lic] = await Promise.all([ask("settings.computers"), ask("settings.license")]);
    list = Array.isArray(servers?.servers) ? servers.servers.map((s: Dyn) => ({ ...s, enrollment: s.enrollment ?? "approved" })) : null;
    licence = lic?.state;
    read = true;
    redraw();
    poll();
  }

  /** While a line waits to be pasted, look again every few seconds. One chain at a time. */
  function poll(): void {
    if (polling || !sheet?.code || sheet.approved || c.still()) return;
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
    const head = `<b>${E(s.name)}</b>${s.role === "space" ? ", the main computer" : ""}. ${state(s)}.${facts ? ` ${E(facts)}.` : ""}`;
    if (s.role === "space") return L(head);
    if (removing === s.serverId) return L(`${head} Removing it ends its access at once. ${pw("Remove it", "sv-removego", `data-id="${E(s.serverId)}"`)} ${pw("Cancel", "sv-removex", "", "q")}`);
    return L(`${head} ${pw("Remove", "sv-remove", `data-id="${E(s.serverId)}"`, "q")}`);
  }

  /** The computers part of the page, or "" when this person may not see it. */
  function html(): string {
    if (!read) return L("Reading the computers.", "g");
    if (!list) return "";
    // the one being added is shown in its own steps below, not twice
    const inSheet = sheet ? phaseOf(sheet, list).arrived?.serverId : null;
    let h = list.filter((s) => s.serverId !== inSheet).map(row).join("") || L("No computer is connected yet.", "g");
    h += sheet ? `<div class="vs-d">${adding(sheet)}</div>` : L(pw("Add a computer", "sv-add"), "g");
    if (note) h += L(E(note));
    return h;
  }

  function make(): void {
    const s = sheet;
    if (!s) return;
    const nickname = s.nickname.trim();
    if (!validNickname(nickname)) { note = "Give it a short name: letters, digits, spaces or dashes."; return; }
    void run("No command was made.", async () => {
      const got = await act("settings.computer-code", { nickname, idempotencyKey: nonce() });
      if (sheet) sheet = { ...sheet, nickname, code: String(got?.code ?? ""), expiresAt: Number(got?.expiresAt ?? 0), address: got?.address ?? null };
    });
  }

  /** A press on a thing of this part (data-a starts "sv-", given without it). */
  function press(name: string, id: string): void {
    if (busy) return;
    if (name === "add") { note = ""; sheet = { nickname: "", code: null, expiresAt: null, address: null, serverId: null, approved: false }; }
    else if (name === "close") { note = ""; sheet = null; void load(); }
    else if (name === "make") make();
    else if (name === "allow") void run("Not allowed yet.", async () => { await act("settings.computer-allow", { serverId: id }); if (sheet?.code) sheet = { ...sheet, approved: true, serverId: id }; });
    else if (name === "deny") void run("Not refused.", async () => { await act("settings.computer-deny", { serverId: id }); if (sheet?.code) sheet = null; });
    else if (name === "remove") removing = id;
    else if (name === "removex") removing = "";
    else if (name === "removego") void run("Not removed.", async () => { await act("settings.computer-remove", { serverId: id }); removing = ""; });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => { if (key === "svname" && sheet) sheet = { ...sheet, nickname: value }; };

  return { load, html, press, input };
}
