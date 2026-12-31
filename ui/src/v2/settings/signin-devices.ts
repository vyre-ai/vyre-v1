// Devices on the Security page: where the account is signed in, sign one or all others out, leave this Space, and the addresses the account was carried to.
// Each of the three changes asks first and says what will happen.
import { esc as E } from "./esc.ts";
import type { Maps, OwnDef, Part } from "./own-parts.ts";

const none = (): unknown => ({});
export const mapsSigninDevices: Maps = {
  get: {
    "mydevices.list": { cap: "devices.mine", input: none },
    "mydevices.security": { cap: "identity.security.get", input: none },
    "mydevices.space": { cap: "spaces.switcher", input: none },
  },
  act: {
    "mydevices.revoke": { cap: "devices.revoke" },
    "mydevices.revoke-others": { cap: "devices.revoke_others" },
    "mydevices.leave": { cap: "spaces.leave" },
  },
};

interface Device { id: string; name: string; current?: boolean; lastSeenAt?: number; location?: string; revokedAt?: number }
interface Carried { origin: string; at: number }
interface Space { kind: "personal" | "team"; name: string; role: string }

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const host = (origin: string): string => {
  try { return new URL(origin).host; } catch { return origin; }
};

function make(c: Part) {
  let devices: Device[] | null = null, carried: Carried[] | null = null, space: Space | null = null;
  let read = false, busy = false, note = "", left = "";
  /** What is being confirmed: nothing, one device by id, every other device, or leaving. */
  let asking: { what: "" | "one" | "all" | "leave"; id: string } = { what: "", id: "" };
  const still = (): void => { asking = { what: "", id: "" }; };

  async function load(): Promise<void> {
    const [list, sec, sp] = (await Promise.all([c.ask("mydevices.list"), c.ask("mydevices.security"), c.ask("mydevices.space")])) as [{ devices?: Device[] } | null, { carried?: Carried[] } | null, Space | null];
    devices = list?.devices ? list.devices.filter((d) => d.revokedAt === undefined).sort((a, b) => Number(!!b.current) - Number(!!a.current)) : null;
    carried = sec?.carried ?? null;
    space = sp;
    read = true;
    c.redraw();
  }

  async function run(failed: string, go: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; c.redraw();
    try { note = await go(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    still();
    if (left) c.redraw(); else await load();
  }

  const confirm = (words: string, yes: string, action: string): string =>
    c.L(words) + c.L(`${c.btn(busy ? "Working" : yes, `dev-${action}`, "", "pri")} ${c.pw("Cancel", "dev-cancel", "", "q")}`);

  function devicesHtml(): string {
    if (!devices) return c.L("Your devices could not be loaded.", "g");
    if (!devices.length) return c.L("No devices to show.", "g");
    let h = c.L("Your devices");
    for (const d of devices) {
      const seen = d.current ? "This device" : d.lastSeenAt ? `Last seen ${E(c.fmtAt(d.lastSeenAt))}` : "Not seen yet";
      h += c.L(`${E(d.name)}. ${seen}${d.location ? `, ${E(d.location)}` : ""}. ${d.current ? "" : c.pw("Sign out", "dev-ask", `data-id="${E(d.id)}"`, "q")}`);
      if (asking.what === "one" && asking.id === d.id) h += confirm(`Sign out ${E(d.name)}? It has to sign in again to reach your account.`, "Sign it out", "one");
    }
    const others = devices.filter((d) => !d.current).length;
    if (!others) return h;
    if (asking.what !== "all") return h + c.L(c.pw("Sign out of every other device", "dev-askall", "", "q"));
    return h + confirm(`Sign out of every other device? ${others === 1 ? "1 device has" : `${others} devices have`} to sign in again. This device stays signed in.`, "Sign them out", "all");
  }

  const carriedHtml = (): string => (carried ?? []).slice(0, 3)
    .map((s) => c.L(`Signed in from ${E(host(s.origin))}, to bring your account to another Space, ${E(c.fmtAt(s.at))}.`, "g")).join("");

  function leaveHtml(): string {
    if (space?.kind !== "team") return "";
    const name = E(space.name);
    if (space.role === "owner") return c.L(`You own ${name}. Transfer ownership first, then you can leave.`, "g");
    if (asking.what !== "leave") return c.L(c.pw(`Leave ${name}`, "dev-askleave", "", "q"));
    return confirm(`Leave ${name}? You lose access to it on every device. Hand over the agents others need first.`, "Leave", "leave");
  }

  function html(): string {
    if (left) return c.L(`You left ${E(left)}.`);
    if (!read) return c.L("Reading your devices.", "g");
    const h = devicesHtml() + carriedHtml() + leaveHtml();
    return note ? h + c.L(E(note)) : h;
  }

  function press(name: string, id: string): void {
    if (busy || left) return;
    const other = (x: string): boolean => devices?.some((d) => d.id === x && !d.current) ?? false;
    if (name === "cancel") still();
    else if (name === "ask" && other(id)) { asking = { what: "one", id }; note = ""; }
    else if (name === "askall") { asking = { what: "all", id: "" }; note = ""; }
    else if (name === "askleave") { asking = { what: "leave", id: "" }; note = ""; }
    else if (name === "one" && asking.what === "one" && other(asking.id)) {
      const deviceId = asking.id;
      void run("Not signed out.", async () => { await c.act("mydevices.revoke", { deviceId }); return "Signed out."; });
    } else if (name === "all" && asking.what === "all") {
      void run("Not signed out.", async () => { await c.act("mydevices.revoke-others", {}); return "Signed out of every other device."; });
    } else if (name === "leave" && asking.what === "leave" && space?.kind === "team" && space.role !== "owner") {
      const from = space.name;
      void run("You have not left.", async () => { await c.act("mydevices.leave", { confirm: true }); left = from; return ""; });
    }
    c.redraw();
  }

  return { load, html, press, input: (): void => {} };
}

export const partSigninDevices: OwnDef = { page: "security", prefix: "dev", make };
