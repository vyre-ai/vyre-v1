// What Files reads to show one tree: folders and files, connected drives and lists, as one kind of thing (a Node). Every name in a Node is outside text and is only ever set as text.
// Step 7, "one place for all files" (DESIGN-AGENTS-2.0.md part 25). A connected database is a drive too: its tables are inside and are read as they are now.

export type NodeKind = "folder" | "file" | "page" | "company" | "list" | "drive" | "database" | "dbtable";

export interface Node {
  kind: NodeKind;
  /** A folder id, a file id, a list\x27s type key, or "company". A drive\x27s id is its folder\x27s id, so it opens like any folder. */
  id: string;
  name: string;
  /** The folder it is in, so a move can be taken back. */
  parent?: string;
  /** A place the product keeps where it is: it has no rename, move or delete. */
  fixed?: boolean;
  /** A person or agent id: who last changed a file, who made a folder. */
  by?: string;
  at?: number;
  /** Files and folders inside a folder; rows inside a list. */
  count?: number;
  /** How many of a folder's `count` are folders; the rest are files. */
  folders?: number;
  /** Where it really lives when that is not here: "Google Drive", "HubSpot". */
  from?: string;
  /** A file\x27s kind ("pdf", "markdown"), for its picture. */
  type?: string;
  /** The folder it is in, on a search result. */
  where?: string;
  /** A connected drive that does not answer, or whose computer is off. */
  away?: boolean;
}

/** The front of Files: what changed lately, then the folders, then the connected places. `missing` names a part that could not be read, so the screen says so. */
export interface Front {
  changed: Node[];
  folders: Node[];
  drives: Node[];
  /** The person's own folder: where a file added on the front goes. */
  home?: { id: string; name: string };
  missing: ("changed" | "drives" | "databases" | "lists" | "pages")[];
}

/** One folder opened. `next` is there when there is more to read. */
export interface Inside {
  nodes: Node[];
  total: number;
  next?: string;
  /** The folder a file added here goes into, when that is not the thing opened (Company keeps its files in shared knowledge). */
  into?: string;
  /** Its files are on someone's computer and are not copied here, so none are listed. */
  stays?: { path?: string };
}
