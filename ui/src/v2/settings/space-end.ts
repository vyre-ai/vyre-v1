// Hand the Space to another person, delete it, or cancel a deletion, on the General page (was Console > Transfer or delete).
// Only the owner hands over or deletes. While a deletion is scheduled an admin can cancel it too. Leaving is in signin-devices.ts.
// The export itself is taken and downloaded on the Storage and backup page (export.ts); here it is only checked.
import type { LiveMap } from "../provider/types.ts";
import { why } from "../why.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Space { name: string; legalName?: string; owner: string; kind?: string; deletionAt?: number }
interface Person { id: string; name: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const none = (): unknown => ({});

const people: LiveMap = {
  cap: "access.principals.list",
  input: () => ({ kind: "person", status: "active", limit: 500 }),
  out: async (a, _i, _also, call): Promise<Person[] | null> => {
    let page = obj(a);
    if (!Array.isArray(page["principals"])) return null;
    const all = [...(page["principals"] as Person[])];
    for (let n = 0; call && page["next"] && n < 20; n++) {
      page = obj(await call("access.principals.list", { kind: "person", status: "active", limit: 500, cursor: page["next"] }));
      all.push(...((page["principals"] as Person[] | undefined) ?? []));
    }
    return all.map((p) => ({ id: p.id, name: p.name }));
  },
};

export const mapsSpaceEnd: Maps = {
  get: {
    "spx.space": { cap: "spaces.get", input: none },
    "spx.export": { cap: "spaces.export_latest", input: none },
    "spx.people": people,
  },
  act: {
    "spx.transfer": { cap: "spaces.transfer_ownership" },
    "spx.delete": { cap: "spaces.delete" },
    "spx.keep": { cap: "spaces.delete_cancel", input: none },
  },
};

/** The name a person types to delete the Space: its legal name when it has one. The server asks for the same. */
const deleteName = (s: Space): string => (s.legalName?.trim() ? s.legalName : s.name).trim();

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, L, pw, btn, inp } = c;
  let space: Space | null = null, me = "", admin = false, read = false;
  let others: Person[] | null = null, to = "", picking = false;
  let deleting = false, exportedAt: number | undefined, checked = false, skip = false, typed = "";
  let busy = false, note = "";

  const owner = (): boolean => !!me && me === space?.owner;
  const closeDelete = (): void => { deleting = false; skip = false; typed = ""; checked = false; exportedAt = undefined; };
  const close = (): void => { picking = false; to = ""; closeDelete(); };

  async function load(): Promise<void> {
    const [who, got] = await Promise.all([ask("settings.whoami"), ask("spx.space")]);
    me = String(who?.principal?.id ?? "");
    admin = Array.isArray(who?.permissions) && who.permissions.includes("access.manage");
    space = (got?.space as Space | undefined) ?? null;
    read = true;
    redraw();
  }

  async function readPeople(): Promise<void> {
    const got = await ask("spx.people");
    others = Array.isArray(got) ? (got as Person[]).filter((p) => p.id !== me) : null;
    if (!others) { picking = false; note = "The list of people could not be loaded."; }
    redraw();
  }

  async function readExport(): Promise<void> {
    checked = false; redraw();
    const got = await ask("spx.export");
    exportedAt = typeof got?.at === "number" ? got.at : undefined;
    checked = true;
    redraw();
  }

  async function run(failed: string, done: string, name: string, input: Record<string, unknown>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try {
      note = held(await act(name, input)) ?? done;
      close();
    } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await load();
  }

  function transfer(): string {
    let h = `<p class="vs-sub">Transfer ownership</p>`;
    if (!picking) return h + L(pw("Hand the Space to someone else", "spx-pick", "", "q"));
    if (!others) return h + L("Reading the people.", "g");
    if (!others.length) return h + L("Nobody else is in this Space yet.", "g") + L(pw("Cancel", "spx-close", "", "q"));
    const chosen = others.find((p) => p.id === to);
    h += L("Who should own it?", "g");
    h += others.map((p) => L(pw(E(p.name), "spx-to", `data-id="${E(p.id)}" aria-pressed="${p.id === to}"`, p.id === to ? "on" : "q"))).join("");
    if (!chosen) return h + L(pw("Cancel", "spx-close", "", "q"));
    h += L(`Make ${E(chosen.name)} the Owner? You become an Admin and cannot undo this yourself.`);
    return h + L(`${btn(busy ? "Working" : `Make ${E(chosen.name)} the Owner`, "spx-hand", "", "pri")} ${pw("Cancel", "spx-close", "", "q")}`);
  }

  function scheduled(at: number): string {
    let h = `<p class="vs-sub">Delete this Space</p>`;
    h += L(`This Space is scheduled for deletion, ${E(fmtAt(at))}. Everything is removed then. Until then everyone keeps working.`);
    if (owner() || admin) h += L(btn(busy ? "Working" : "Cancel deletion", "spx-keep", "", "pri"));
    return h;
  }

  function remove(s: Space): string {
    let h = `<p class="vs-sub">Delete this Space</p>`;
    h += L("Removes it for everyone after 14 days. You can cancel until then.", "g");
    if (!deleting) return h + L(pw("Delete this Space", "spx-open", "", "q"));
    const name = deleteName(s);
    if (!checked) h += L("Looking for an export.", "g");
    else {
      h += L(exportedAt === undefined ? "Take an export first. It is a zip of everything, to keep." : `Last export taken ${E(fmtAt(exportedAt))}. It has to be from the last 24 hours.`);
      h += L(`Take and download an export on the Storage and backup page. ${pw("Check again", "spx-check", "", "q")}`, "g");
      h += L(skip ? `Nothing is kept once the date passes. ${pw("Keep the export rule", "spx-skip", "", "q")}` : pw("Delete without an export", "spx-skip", "", "q"));
    }
    h += L(`Type ${E(name)} to confirm: ${inp("spx-name", name, typed)}`);
    return h + L(`${btn(busy ? "Working" : "Delete the Space", "spx-delete", "", "pri")} ${pw("Keep the Space", "spx-close", "", "q")}`);
  }

  function html(): string {
    if (!read || !space) return "";
    let h = owner() ? transfer() : "";
    if (space.deletionAt !== undefined) h += scheduled(space.deletionAt);
    else if (owner()) h += remove(space);
    return note ? h + L(E(note)) : h;
  }

  function confirmDelete(): void {
    if (!space || !owner() || !deleting || !checked || space.deletionAt !== undefined) return;
    const name = deleteName(space);
    if (exportedAt === undefined && !skip) note = "Take an export first, or choose to delete without one.";
    else if (typed.trim() !== name) note = `Type ${name} exactly.`;
    // the server checks the name and the age of the export again
    else void run("Nothing was scheduled.", "Scheduled. Everything is removed in 14 days unless you cancel.", "spx.delete", { confirmName: typed.trim(), ...(skip ? { withoutExport: true } : {}) });
  }

  return {
    load,
    html,
    press(name, id) {
      if (busy || !space) return;
      if (name === "close") { close(); note = ""; }
      else if (name === "pick" && owner()) { close(); note = ""; picking = true; others = null; void readPeople(); }
      else if (name === "to" && picking && others?.some((p) => p.id === id)) { to = id; note = ""; }
      else if (name === "hand" && owner() && picking) {
        const p = others?.find((x) => x.id === to);
        if (p) void run("The Space was not handed over.", `${p.name} is the Owner now.`, "spx.transfer", { to: p.id });
      } else if (name === "open" && owner()) { close(); note = ""; deleting = true; void readExport(); }
      else if (name === "check" && deleting) { note = ""; void readExport(); }
      else if (name === "skip" && deleting) { skip = !skip; note = ""; }
      else if (name === "delete") confirmDelete();
      else if (name === "keep" && space.deletionAt !== undefined && (owner() || admin)) void run("The deletion was not cancelled.", "Deletion cancelled. The Space carries on.", "spx.keep", {});
      redraw();
    },
    input(key, value) { if (key === "name") typed = value; },
  };
}

export const partSpaceEnd: OwnDef = { page: "general", prefix: "spx", make };
