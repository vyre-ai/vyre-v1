// A chat whose work folder is a folder on the person's own computer works in it in place, as Claude Code does in a terminal: its turn goes to that computer and the program starts in that folder.
// It never goes anywhere else instead. A computer that is off, another person's folder, or a model that has no file tools of its own ends the turn with the reason, so nobody is answered from an
// empty folder that looks like theirs. The computer itself takes the folder only if the person added it there (modules/engine/session.ts folderHere) and removes only folders Vyre made.
import { DriverError } from "../../agent/src/drivers/api/driver.ts";
import type { SessionSpec } from "../../agent/src/turn-engine/types.ts";

export interface FolderPlace {
  /** The folder's path on the computer it is on. */
  path: string;
  deviceId: string;
  name: string;
  /** The chat's folder in Files: what a yes to its tools is kept for. */
  folderId?: string;
}
export type FolderOfChat = (spec: SessionSpec) => Promise<FolderPlace | "theirs" | "removed" | null>;

/** The engines that may work in a person's folder. Codex is out: it still starts a program named in the folder's own settings when the person trusted the folder before. */
const WORKS_IN_A_FOLDER: ReadonlySet<string> = new Set(["claude_code"]);
const DEEPEST = 64;

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;
interface Added {
  folders: Array<{ folderId: string; path: string; deviceId?: string; name?: string }>;
  theirs?: boolean;
  removed?: boolean;
}

/** A folder's place below the added one, written as that computer writes paths. */
function below(root: string, names: readonly string[]): string {
  if (names.some((n) => n === "" || n === "." || n === ".." || /[\\/\0]/.test(n)))
    throw new DriverError("engine.folder_gone", "That folder has a name your computer cannot open.");
  const sep = root.includes("\\") ? "\\" : "/";
  return names.length === 0 ? root : [root.replace(/[\\/]+$/, ""), ...names].join(sep);
}

/** Where the folder is: on the asker's computer, itself or inside an added one; on somebody else's ("theirs"); once added and since removed; or not on anybody's (null). */
async function place(call: Call, person: string, folderId: string): Promise<FolderPlace | "theirs" | "removed" | null> {
  const names: string[] = [];
  let at: string | undefined = folderId;
  for (let depth = 0; at !== undefined && depth < DEEPEST; depth++) {
    // a failed look is not "no folder": it throws, and the turn says it could not start
    const out = (await call("mounts.engine_folders", { person, folderId: at })) as Added;
    const mine = out.folders.find((f) => f.folderId === at && typeof f.deviceId === "string");
    if (mine) return { path: below(mine.path, names), deviceId: mine.deviceId!, name: mine.name ?? "the folder" };
    if (out.theirs === true) return "theirs";
    if (out.removed === true) return "removed";
    const got = (await call("files.folder.get", { folderId: at })) as { folder: { name: string; parentId?: string } };
    names.unshift(got.folder.name);
    at = got.folder.parentId;
  }
  return null;
}

export function folderOfChat(call: Call): FolderOfChat {
  return async (spec) => {
    if (spec.tools === "none" || spec.lean === true || spec.threadId.startsWith("oneshot_")) return null;
    let folderId: string | undefined;
    try {
      folderId = ((await call("threads.get", { threadId: spec.threadId }, spec.asker)) as { thread?: { folderId?: string } })
        .thread?.folderId;
    } catch (e) {
      // a thread the chat module does not know (an automation step) has no work folder; any other failure must not pass for that
      if ((e as { code?: string }).code === "validation.not_found") return null;
      throw e;
    }
    if (!folderId) return null;
    const at = await place(call, spec.asker, folderId);
    return at && typeof at === "object" ? { ...at, folderId } : at;
  };
}

/** The computer to run a folder chat's turn on, or the reason it cannot run. */
export function folderDevice(
  folder: FolderPlace | "theirs" | "removed",
  spec: SessionSpec,
  relay: {
    devices?(person?: string): Array<{ deviceId: string; person: string; engines: string[] }>;
    connected(nodeId: string): boolean;
    secure(nodeId: string): boolean;
  },
  nodeIdOf: (deviceId: string) => string,
): { nodeId: string; path: string } {
  if (folder === "theirs")
    throw new DriverError("engine.folder_theirs", "This folder is on another person's computer, so only they can work in it.");
  if (folder === "removed")
    throw new DriverError("engine.folder_removed", "This folder was removed from Vyre. Add it again from your computer to work in it.");
  const driver = spec.account?.driver ?? "";
  if (!WORKS_IN_A_FOLDER.has(driver))
    throw new DriverError("engine.folder_model", "Working in a folder on your computer needs a Claude sign-in for now. ChatGPT there comes later.");
  const nodeId = nodeIdOf(folder.deviceId);
  const linked = (relay.devices?.(spec.asker) ?? []).some(
    (l) => l.person === spec.asker && l.deviceId === folder.deviceId && l.engines.includes(driver),
  );
  if (!linked || !relay.connected(nodeId))
    throw new DriverError(
      // not engine.device_off: that card offers to run on the server, and the server does not have this folder
      "engine.folder_off",
      `The computer that holds ${folder.name} is off or Vyre is closed on it, so nothing can be done in it now.`,
    );
  if (!relay.secure(nodeId))
    throw new DriverError("engine.link_insecure", "Your computer's link to the Space is not private (https).");
  return { nodeId, path: folder.path };
}
