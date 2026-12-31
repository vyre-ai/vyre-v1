// This computer in Settings: the phone address (claim a name, copy its link, show its QR, release it) and, on Windows only, the one-time sandbox setup.
// The calls are the ones the older This device page makes: network.phone, network.phone_claim, network.phone_release, and the desktop shell's windows_sandbox_state and setup_windows_sandbox.
import { WIN_SANDBOX, winSandboxRow } from "./computers-model.ts";
import type { WinSandboxPhase } from "./computers-model.ts";
import { esc as E } from "./esc.ts";

export interface PhoneInfo {
  state: "none" | "claiming" | "claimed" | "releasing" | "failed";
  name?: string;
  url?: string;
  link?: string;
  online: boolean;
  detail?: string;
}
type Invoke = (cmd: string) => Promise<unknown>;

/** `c` carries what the page draws with and reads through (settings.ts). */
export interface ThisComputerDeps {
  /** A read that throws when it fails, so a failure is not taken for "nothing here". */
  look(q: "settings.phone", input: Record<string, never>): Promise<unknown>;
  act(a: "settings.phone-claim" | "settings.phone-release", input: Record<string, unknown>): Promise<unknown>;
  redraw(): void;
  nonce(): string;
  space(): string;
  later(fn: () => void, ms: number): void;
  still(): boolean;
  /** Whether this part is on the screen: it looks again only while it is. */
  shown(): boolean;
  gone(): boolean;
  copied(k: string): boolean;
  L(html: string, cls?: string): string;
  pw(text: string, a: string, attrs?: string, cls?: string): string;
  btn(label: string, a: string, attrs?: string, cls?: string): string;
  inp(k: string, placeholder: string, value: string): string;
  /** The desktop shell. Left out, it is found on the window; null is a browser or a phone. */
  invoke?: Invoke | null;
  /** Dark modules of a QR code, or null when the text is too long. Without it there is no QR button. */
  qr?(text: string): boolean[][] | null;
}

const WHAT = "Open this computer from your phone at a short address, while it is on and online. Everything is sealed between your phone and this computer.";
const RULE = "Use 3 to 32 letters, numbers or dashes, starting with a letter.";
/** What a person types, as the name sent: lower case, without a pasted `.vyre.run`. */
const nameOf = (s: string): string => s.trim().toLowerCase().replace(/\.vyre\.run$/, "");
const validName = (s: string): boolean => /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(nameOf(s));
const moving = (p: PhoneInfo): boolean => p.state === "claiming" || p.state === "releasing";

function qrSvg(m: boolean[][]): string {
  const quiet = 3, box = m.length + quiet * 2;
  const d = m.map((row, r) => row.map((dark, c) => (dark ? `M${c + quiet} ${r + quiet}h1v1h-1z` : "")).join("")).join("");
  return `<svg viewBox="0 0 ${box} ${box}" width="220" height="220" role="img" aria-label="QR code for your phone link" shape-rendering="crispEdges"><rect width="${box}" height="${box}" fill="white"/><path d="${d}" fill="black"/></svg>`;
}

export function makeThisComputer(c: ThisComputerDeps) {
  const { L, pw, btn, inp } = c;
  const invoke: Invoke | null = c.invoke !== undefined ? c.invoke : ((globalThis as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke ?? null);
  let phone: PhoneInfo | null = null;
  let phase: "loading" | "ready" | "failed" | "absent" = "loading";
  let name: string | null = null; // the claim field, when it is open
  let confirming = false, showQr = false, busy = false, note = "", polling = false;
  let win: WinSandboxPhase = { kind: "hidden" };

  async function readPhone(): Promise<void> {
    try {
      const p = (await c.look("settings.phone", {})) as PhoneInfo | null | undefined;
      phone = p?.state ? p : null;
      phase = phone ? "ready" : "absent";
    } catch (e) {
      if ((e as { name?: string } | null)?.name === "NotAvailableError") phase = "absent";
      else if (!phone) phase = "failed"; // one lost answer keeps what is on the screen
    }
  }

  async function readWindows(): Promise<void> {
    if (!invoke || win.kind !== "hidden") return; // asked, restart and refused stay as they are
    try { win = winSandboxRow((await invoke("windows_sandbox_state")) as { supported: boolean; on: boolean } | null); }
    catch { win = { kind: "hidden" }; } // a shell that does not know the command: no row
  }

  async function load(): Promise<void> {
    await Promise.all([readPhone(), readWindows()]);
    c.redraw();
  }

  /** Looks again while this is on the screen: quickly while the computer works, slowly otherwise. It redraws only on a change, so typing is not lost. */
  function poll(): void {
    if (polling || !phone || c.still() || c.gone()) return;
    polling = true;
    c.later(() => {
      polling = false;
      if (c.gone() || !c.shown()) return;
      const was = JSON.stringify(phone);
      void readPhone().then(() => { if (JSON.stringify(phone) !== was) c.redraw(); else poll(); });
    }, phone && moving(phone) ? 1000 : 10_000);
  }

  async function run(failed: string, go: () => Promise<unknown>, done: () => void): Promise<void> {
    if (busy) return;
    busy = true; note = ""; c.redraw();
    try { await go(); done(); await readPhone(); } catch { note = failed; }
    busy = false;
    c.redraw();
  }

  async function setup(): Promise<void> {
    if (!invoke || win.kind === "asking") return;
    win = { kind: "asking" }; c.redraw();
    try { await invoke("setup_windows_sandbox"); win = { kind: "restart" }; }
    catch (e) { win = { kind: "failed", why: typeof e === "string" ? e : "Windows did not turn WSL on." }; }
    c.redraw();
  }

  function claimForm(value: string): string {
    return L(`${inp("tcname", "alex", value)}.vyre.run`)
      + L(`${btn(busy ? "Claiming" : "Claim", "tc-claim", "", "pri")} ${pw("Cancel", "tc-close", "", "q")}`);
  }

  function held(p: PhoneInfo, n: string): string {
    const status = p.state === "releasing" ? "Releasing" : p.online ? "Online" : "Offline";
    const head = L(`<b>${E(n)}.vyre.run</b> ${status}`) + L(WHAT, "g")
      + (p.state === "claimed" && !p.online ? L('This computer is not connected to the relay. A phone sees "asleep" until it is back online.', "g") : "");
    if (p.state === "releasing") return head;
    if (confirming) return head + L(`Release ${E(n)}.vyre.run? ${btn(busy ? "Releasing" : "Release", "tc-releasego", "", "pri")} ${pw("Cancel", "tc-releaseno", "", "q")}`);
    const matrix = showQr && p.link ? c.qr?.(p.link) : null;
    const link = p.link ? `${pw(c.copied("tclink") ? "Copied" : "Copy link", "copy", `data-k="tclink" data-txt="${E(p.link)}"`)} ${c.qr ? pw("QR", "tc-qr") : ""} ` : "";
    return head + L(`${link}${pw("Release", "tc-release")}`)
      + (showQr && p.link ? L(matrix ? qrSvg(matrix) : "This link is too long for a QR code. Copy it instead.") + L(pw("Done", "tc-qrclose", "", "q")) : "");
  }

  function phoneHtml(): string {
    if (phase === "absent") return "";
    const title = L("<b>Phone access</b>");
    if (phase === "failed") return title + L(`Phone access could not be loaded. ${pw("Try again", "tc-retry")}`);
    if (!phone) return title + L("Looking for your phone address.", "g");
    const said = note ? L(E(note)) : "";
    if ((phone.state === "claimed" || phone.state === "releasing") && phone.name) return held(phone, phone.name) + said;
    if (phone.state === "claiming") return title + L("Claiming", "g");
    const why = phone.state === "failed" ? L(E(phone.detail ?? "Could not claim that name.")) : "";
    if (name !== null) return title + L(WHAT, "g") + claimForm(name) + said;
    return title + L(WHAT, "g") + why + L(pw(phone.state === "failed" ? "Try again" : "Claim a name", "tc-open")) + said;
  }

  function windowsHtml(): string {
    if (win.kind === "hidden") return "";
    const head = L(`<b>${E(WIN_SANDBOX.label)}</b>`) + L(E(WIN_SANDBOX.help), "g");
    if (win.kind === "restart") return head + L(E(WIN_SANDBOX.restart));
    if (win.kind === "asking") return head + L("Waiting for Windows", "g");
    return head + (win.kind === "failed" ? L(E(win.why)) : "") + L(btn("Set up", "tc-winsetup"));
  }

  function html(): string {
    poll();
    return phoneHtml() + windowsHtml();
  }

  /** A press on a thing of this part (data-a starts "tc-", given without it). */
  function press(what: string): void {
    if (what === "winsetup") return void setup();
    if (busy) return;
    note = "";
    if (what === "retry") { phase = "loading"; void load(); }
    else if (what === "open") name = phone?.name ?? "";
    else if (what === "close") name = null;
    else if (what === "release") { confirming = true; showQr = false; }
    else if (what === "releaseno") confirming = false;
    else if (what === "qr") showQr = true;
    else if (what === "qrclose") showQr = false;
    else if (what === "releasego") return void run("Could not release it. Try again.", () => c.act("settings.phone-release", { idempotencyKey: `phone-${c.nonce()}` }), () => { confirming = false; });
    else if (what === "claim") {
      const typed = name ?? "";
      if (!validName(typed)) note = RULE;
      else return void run("Could not start. Try again.", () => c.act("settings.phone-claim", { idempotencyKey: `phone-${c.nonce()}`, name: nameOf(typed), nickname: c.space() }), () => { name = null; });
    }
    c.redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => { if (key === "tcname" && name !== null) name = value; };

  return { load, html, press, input };
}
