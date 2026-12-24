// Ask to join, on the Team page: one link anyone can open to ask, and the people who asked through it, each to allow or deny. Allowing makes their one-time invite link (people.ts shows it).
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

interface Link { on: boolean; role: string; address?: string }
interface Asked { id: string; name: string; email: string; note?: string; role: string }

/** `c` carries what people.ts draws with and reads through, and `allowed`: what happens with the invite link Allow made. */
export function makeAsking(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, menu, run, roleName, given, a, copied, allowed } = c;
  let link: Link | null = null, asked: Asked[] = [];
  let replacing = false;

  /** Read what there is to show; a person who may not invite is shown none of it. */
  async function load(mayInvite: boolean): Promise<void> {
    const [l, list] = mayInvite ? await Promise.all([ask("settings.join-link"), ask("settings.asking")]) : [null, null];
    link = l?.link ?? null;
    asked = list?.requests ?? [];
  }

  function request(r: Asked): string {
    const role = roleName(r.role);
    return L(`${E(r.name)} (${E(r.email)}) asks to join${role ? ` as ${a(role)} ${E(role)}` : ""}. ${btn("Allow", "tm-joinallow", `data-id="${E(r.id)}"`, "pri")} ${pw("Deny", "tm-joindeny", `data-id="${E(r.id)}"`, "q")}`)
      + (r.note ? L(`They wrote: ${E(r.note)}`, "g") : "");
  }

  function reusable(l: Link): string {
    if (!l.on) return L(`Anyone can ask to join with one link. It is off. ${pw("Turn it on", "tm-joinon")}`, "g");
    const address = l.address ? L(`<code class="vs-code">${E(l.address)}</code> ${pw(copied("tmjoin") ? "Copied" : "Copy the link", "copy", `data-k="tmjoin" data-txt="${E(l.address)}"`)}`) : "";
    const as = menu("tmjoinas", roleName(l.role) || "Choose a role", given().map((r: { id: string; name: string }) => [r.id, r.name]), l.role, "tm-joinas");
    const change = replacing
      ? `<div class="vs-d">${L("Make a new link? The old link stops working.")}${L(`${btn("Make a new link", "tm-joinnewgo", "", "pri")} ${pw("Cancel", "tm-joinnewx", "", "q")}`)}</div>`
      : L(`${pw("New link", "tm-joinnew", "", "q")} ${pw("Turn it off", "tm-joinoff", "", "q")}`);
    return L("Anyone with this link can ask to join, and you allow each one.", "g") + address + L(`They join as ${as}.`, "g") + change;
  }

  const html = (): string => asked.map(request).join("") + (link ? reusable(link) : "");

  /** A press whose name starts "join", given without it. */
  function press(name: string, id: string, v: string): void {
    if (name === "on") void run("The link was not turned on.", () => act("settings.join-on", { role: link?.role }));
    else if (name === "as") void run("The role was not changed.", () => act("settings.join-on", { role: v }));
    else if (name === "off") { replacing = false; void run("The link was not turned off.", () => act("settings.join-off", {})); }
    else if (name === "new") replacing = true;
    else if (name === "newx") replacing = false;
    else if (name === "newgo") { replacing = false; void run("No new link was made.", () => act("settings.join-new", {})); }
    else if (name === "deny") void run("Not denied.", () => act("settings.join-deny", { requestId: id }));
    else if (name === "allow") {
      const r = asked.find((x) => x.id === id);
      if (r) void run("Not allowed in.", async () => allowed(String((await act("settings.join-allow", { requestId: id }))?.link ?? ""), r.email));
    }
    redraw();
  }

  return { load, html, press };
}
