// An open folder below its sentence and chats. With chats in it: its folders, what changed today, and all files one press away. Without any: its files, as ever.
import { esc } from "../esc.ts";
import { dayIn, currentZones } from "../../../../lib/zones.ts";
import { row } from "./view.ts";
import type { Look } from "./view.ts";
import type { Node } from "./queries.ts";

const TODAY = 8;

export function folderBody(o: { nodes: readonly Node[]; look: Look; talked: boolean; all: boolean; files: string }): string {
  if (!o.talked) return o.files;
  if (o.all) return `<h2>Files</h2>${o.files}<button class="lk fcall" data-a="files">Show less</button>`;
  const zone = currentZones().space;
  const folders = o.nodes.filter((n) => n.kind === "folder");
  const today = o.nodes.filter((n) => n.kind !== "folder" && n.at !== undefined && dayIn(n.at, zone) === dayIn(o.look.now, zone)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, TODAY);
  const list = (title: string, ns: readonly Node[]): string => (ns.length ? `<h2>${esc(title)}</h2><div class="fl">${ns.map((n) => row(n, o.look)).join("")}</div>` : "");
  return list("Folders", folders) + list("Changed today", today) + (o.nodes.length ? `<button class="lk fcall" data-a="files">All files</button>` : "");
}
