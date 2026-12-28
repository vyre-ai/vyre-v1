// The names behind a held change to a note: which note, and who gets what. Read as the person who is asked; what can not be named gives null, and then nobody is asked.
import type { HoldPlace } from "../../../lib/hold-places.ts";
import type { Reader } from "../../../lib/thing-name.ts";
import { visibleText } from "../../../lib/visible-text.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" ? (v as Obj) : {});
const short = (v: unknown, max = 40): string => (typeof v === "string" ? visibleText(v.trim().split("\n")[0]!, max) : "");
const SHOWN = 4;
const CAN: Readonly<Record<string, string>> = { view: "can open it", edit: "can edit it", remove: "no longer gets it" };
const SPACE: Readonly<Record<string, string>> = { view: "everyone in the Space can open it", edit: "everyone in the Space can edit it", off: "no longer open to the whole Space" };

async function personName(read: Reader, id: unknown): Promise<{ name: string; guest: boolean }> {
  const p = obj(obj(await read("access.principals.get", { principal: { kind: "person", id } }))["principal"]);
  const roles = p["roles"];
  const guest = Array.isArray(roles) && roles.length > 0 && roles.every((r) => r === "rol_guest");
  const name = short(p["name"]);
  return { name: name && guest ? `${name} (guest)` : name, guest };
}

/** "everyone in the Space can open it, Tess (guest) can edit it": the widest first, then guests, so a cut never hides them. */
async function sharedTo(read: Reader, i: Obj): Promise<string> {
  const people = Array.isArray(i["people"]) ? i["people"].map(obj) : [];
  const named = await Promise.all(people.map(async (p) => ({ ...(await personName(read, p["personId"])), can: CAN[String(p["role"])] })));
  if (named.some((p) => !p.name || !p.can)) return "";
  const said = named.sort((a, b) => Number(b.guest) - Number(a.guest)).map((p) => `${p.name} ${p.can}`);
  const all = [...(typeof i["space"] === "string" ? [SPACE[i["space"]] ?? ""] : []), ...said.slice(0, SHOWN)];
  if (all.length === 0 || all.includes("")) return "";
  const more = said.length > SHOWN ? ` and ${said.length - SHOWN} more` : "";
  const message = short(obj(i["notify"])["message"], 80);
  return `${all.join(", ")}${more}${message ? `, with the message “${message}”` : ""}`;
}

export async function notePlace(read: Reader, cap: string, i: Obj): Promise<HoldPlace | null> {
  const note = obj(obj(await read("notes.get", { noteId: i["noteId"] }))["note"]);
  if (typeof note["noteId"] !== "string") return null;
  const name = short(note["title"]) || short(note["body"]);
  const where = name ? `the note “${name}”` : "a note without words";
  if (cap === "notes.delete") return { who: note["mine"] === false ? "you" : "", where };
  const who = cap === "notes.set_owner" ? (await personName(read, i["personId"])).name : await sharedTo(read, i);
  return who ? { who, where } : null;
}
