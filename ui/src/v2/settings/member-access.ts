// One colleague's sign-in, opened from their line in Members: the devices they are signed in on, and a reset code when they cannot get in.
import { esc as E } from "./esc.ts";
import type { Dyn } from "./dyn.ts";

interface Device { id: string; name: string; lastSeenAt?: number; location?: string; revokedAt?: number }
interface Preview { hasRecoveryCode: boolean; losses: { kind: string; count: number }[] }

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const LOST: Record<string, [string, string]> = { vault_mine: ["private Vault item", "private Vault items"], private_chats: ["private chat", "private chats"], personal_memory: ["personal memory note", "personal memory notes"] };

export function makeMemberAccess(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, fmtAt, nonce, copied, after } = c;
  let id = "", name = "", note = "";
  let devices: Device[] | null = null, preview: Preview | null = null, code: { text: string; until: number } | null = null;
  let read = false, busy = false, out = "", resetting = false, hide: (() => void) | undefined;

  function close(): void {
    hide?.();
    id = ""; devices = null; preview = null; code = null; read = false; note = ""; out = ""; resetting = false;
  }

  async function load(who: string): Promise<void> {
    const list = await ask("settings.devices", { person: who });
    if (who !== id) return;
    devices = list?.devices ? (list.devices as Device[]).filter((d) => d.revokedAt === undefined) : null;
    read = true;
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await go(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    redraw();
  }

  function device(d: Device): string {
    const seen = [d.location, d.lastSeenAt ? `last here ${fmtAt(d.lastSeenAt)}` : ""].filter(Boolean).join(", ");
    const sure = out === d.id ? `<div class="vs-d">${L(`Sign out ${E(d.name)}? It loses its copy of this workspace the next time it connects.`)}${L(`${btn("Sign it out", "tm-acc-outgo", "", "pri")} ${pw("Keep it", "tm-acc-outx", "", "q")}`)}</div>` : "";
    return L(`${E(d.name)}${seen ? ` <span class="vs-g">${E(seen)}</span>` : ""}${out === d.id ? "" : ` ${pw("Sign out", "tm-acc-out", `data-id="${E(d.id)}"`, "q")}`}`) + sure;
  }

  function reset(): string {
    if (code) {
      return L(`Give ${E(name)} this code privately. It works once, until ${E(fmtAt(code.until))}.`)
        + L(`<code class="vs-code">${E(code.text)}</code> ${pw(copied("tmreset") ? "Copied" : "Copy the code", "copy", `data-k="tmreset" data-txt="${E(code.text)}"`)}`)
        + L("On the sign-in screen they choose Need help signing in, then Use an administrator reset code.", "g");
    }
    if (!resetting) return L(pw("Reset their sign-in", "tm-acc-reset"), "g");
    if (!preview) return L("Looking at what a reset would cost.", "g");
    const lost = preview.losses.filter((l) => l.count > 0).map((l) => `${l.count} ${(LOST[l.kind] ?? ["private item", "private items"])[l.count === 1 ? 0 : 1]}`);
    return `<div class="vs-d">${L(`A reset signs ${E(name)} out everywhere at once.`)}`
      + (lost.length ? L(`${E(lost.join(" and "))} may stay unreadable for good.`) : "")
      + (preview.hasRecoveryCode ? L("They have a recovery code. Ask them to try it first, it loses nothing.") : "")
      + L(`${btn("Make the reset code", "tm-acc-resetgo", "", "pri")} ${pw("Cancel", "tm-acc-resetx", "", "q")}`) + "</div>";
  }

  /** What stands under the person's line; nothing while somebody else's is open. */
  function html(who: string): string {
    if (who !== id) return "";
    const list = !read ? L("Reading their devices.", "g") : !devices ? L("Their devices could not be read.")
      : devices.length ? devices.map(device).join("") : L("They are not signed in anywhere.", "g");
    return `<div class="vs-d vs-who">${list}${reset()}${note ? L(E(note)) : ""}${L(pw("Close", "tm-acc-x", "", "q"))}</div>`;
  }

  function press(what: string, value: string, who: { id: string; name: string } | undefined): void {
    if (what === "open") {
      const again = value === id;
      close();
      if (!again && who) { id = who.id; name = who.name; void load(who.id); }
    } else if (what === "x") close();
    else if (what === "out") out = value;
    else if (what === "outx") out = "";
    else if (what === "outgo") {
      const deviceId = out, on = id;
      out = "";
      void run("Not signed out.", async () => { await act("settings.device-revoke", { deviceId }); await load(on); });
    } else if (what === "reset") {
      resetting = true; preview = null;
      const on = id;
      void run("", async () => {
        const p = await ask("settings.reset-preview", { personId: on });
        if (on !== id) return;
        if (!p?.losses) { resetting = false; note = "What a reset would cost could not be read, so no code can be made."; return; }
        preview = p as Preview;
      });
    } else if (what === "resetx") resetting = false;
    else if (what === "resetgo" && preview) {
      const on = id;
      void run("No code was made.", async () => {
        const made = await act("settings.reset-start", { personId: on, idempotencyKey: nonce() });
        if (on !== id) return;
        code = { text: String(made?.resetCode ?? ""), until: Number(made?.expiresAt ?? 0) };
        // a code left on an open screen is a way in for whoever walks past
        hide?.();
        hide = after(120_000, () => { close(); redraw(); });
        await load(on);
      });
    }
    redraw();
  }

  return { html, press, close };
}
