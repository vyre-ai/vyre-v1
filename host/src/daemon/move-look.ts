// What a move or a copy an agent asks for takes along, and who gets it in the place it goes to, read from the server's own tables and access. The Gate shows this on the question and reads it again at Allow (modules/gate/stands-moves.ts):
// a file that slipped into the folder, or somebody let into the place, while the question waited makes that yes stale.
import type { MoveLook, MoveWho } from "../../../packages/contracts/src/ctx.ts";
import { withInside } from "../../../lib/page-files.ts";
import { newChangers, newReaders, openOutside } from "./save-widens.ts";
import type { MoveReach } from "./save-widens.ts";

type Thing = { type: string; id: string };
type Reads = Parameters<typeof withInside>[0];
type Named = MoveLook["named"][number];

/** The field that names the place. */
const TO: Readonly<Record<string, string>> = { "files.move": "toFolderId", "files.copy": "toFolderId", "files.restore": "toFolderId", "files.folder.move": "toParentId", "folders.move": "parentId" };

export interface MoveLookDeps {
  reach: MoveReach;
  db(): Reads;
  /** Everybody of the Space as one group when all of them are in it. */
  grouped(people: string[], asker: string): MoveWho[];
  /** The agents, links and other holders this is shared with, by name or through a group, here or on a folder above it. */
  named(thing: Thing): Named[];
  /** What else sits in this folder or below it: anything that is no file and no folder. */
  others(folderId: string): Thing[];
  /** The folder at the top of the tree this one is in. */
  topOf(folderId: string): string | undefined;
}

const LEVELS = ["view", "use", "edit", "manage"];

export function createMoveLook(d: MoveLookDeps): (asker: string, mover: string, cap: string, input: unknown) => Promise<MoveLook | null> {
  const inside = (folderId: string, asker: string): MoveLook["inside"] => {
    const at = (table: string, ids: string[], cols: string): Record<string, unknown>[] =>
      Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500)).flatMap((some) =>
        d.db().all(`SELECT id, name, updated_at AS at, ${cols} FROM ${table} WHERE deleted_at IS NULL AND id IN (${some.map(() => "?").join(", ")})`, ...some) as Record<string, unknown>[]);
    const ids = withInside(d.db(), [folderId]);
    const rows = [
      ...at("files_folder", ids.filter((i) => i.startsWith("fld_")), "parent_id AS up, 0 AS version").map((r) => ({ ...r, type: "folder" })),
      ...at("files_file", ids.filter((i) => i.startsWith("fil_")), "folder_id AS up, version").map((r) => ({ ...r, type: "file" })),
    ] as { id: string; name: string; at: number; up: string; version: number; type: string }[];
    const shown = (t: Thing, name: string): string | null => (d.reach.opens(asker, t) ? name : null);
    return [
      ...rows.filter((r) => r.id !== folderId).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((r) => ({ id: r.id, name: shown(r, r.name), mark: JSON.stringify([r.name, r.up, r.version]) })),
      ...d.others(folderId).map((t) => ({ id: t.id, name: null, mark: t.type })),
    ];
  };
  /** Each once, at the highest level it has there. */
  const named = (thing: Thing): Map<string, Named> => {
    const out = new Map<string, Named>();
    for (const n of d.named(thing)) if (LEVELS.indexOf(n.level) > LEVELS.indexOf(out.get(n.id)?.level ?? "")) out.set(n.id, n);
    return out;
  };
  return async (asker, mover, cap, input) => {
    const field = TO[cap];
    if (field === undefined) return null;
    const i = (input ?? {}) as Record<string, unknown>;
    const type = cap.includes("folder") ? "folder" : "file";
    const id = String(i[`${type}Id`]);
    const from: Thing = { type, id };
    const look: MoveLook = { opens: [], opensAndChanges: [], changes: [], onPages: [], pages: [], named: [], inside: type === "folder" ? inside(id, asker) : [] };
    // no folder named: files.folder.move goes to the top of its own tree
    const to = i[field] ?? (cap === "files.folder.move" ? d.topOf(id) : undefined);
    if (typeof to !== "string") return look; // back where it was, or out of every folder
    const place: Thing = { type: "folder", id: to };
    const readers = newReaders(d.reach, from, place, asker);
    const changers = newChangers(d.reach, from, place, asker);
    const before = d.reach.pagesOn(id);
    const pages = d.reach.pagesOn(to).filter((x) => !before.some((b) => b.id === x.id));
    const through = (p: string): boolean => !pages.some(openOutside) && pages.some((x) => d.reach.opens(p, { type: "site", id: x.id }));
    const has = named(from);
    return {
      ...look,
      opens: d.grouped(readers.filter((p) => !changers.includes(p)), asker),
      opensAndChanges: d.grouped(readers.filter((p) => changers.includes(p)), asker),
      changes: cap === "files.copy" ? [] : d.grouped(changers.filter((p) => !readers.includes(p)), asker),
      onPages: d.grouped(d.reach.everyone().filter((p) => p !== asker && !readers.includes(p) && !d.reach.opens(p, from) && through(p)), asker),
      pages: pages.map((x) => ({ id: x.id, access: x.access })),
      named: [...named(place).values()].filter((n) => n.id !== mover && LEVELS.indexOf(n.level) > LEVELS.indexOf(has.get(n.id)?.level ?? "")),
    };
  };
}
