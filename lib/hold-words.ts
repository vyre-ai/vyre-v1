// A held act in a person's words, in one place: the Gate titles the approval task with it and the card reads the same (lane l-chrome2a). "send message" is "send a message", "automations.read_link" is "open example.com",
// and no module name or raw field name is shown. Nothing here decides anything.
import { tableWords } from "./table-words.ts";
import type { Emptied, TableNames } from "./table-words.ts";
import { addressesIn } from "./asked.ts";
import { visibleText } from "./visible-text.ts";
import { HANDLE } from "./vault-use/handles.ts";
import { isSkillFile, skillBringsServers } from "./policy-files.ts";
import { GONE_PHRASES, HOLD_PHRASES } from "./hold-phrases.ts";
import { routineWants } from "./hold-routine.ts";
import { ownShort } from "./hold-own-words.ts";
import { placeShort, type HoldPlace } from "./hold-places.ts";
import type { CardRow } from "./hold-rows.ts";
import { validZone, zoneName } from "./zones.ts";
import { commandAsks } from "./command-asks.ts";
import { outwardOf, posesAsAddress } from "./outward.ts";
import { keySendWords, type KeySend } from "./skill-key-sends.ts";
import { siteLiveWords, type SiteNames } from "./site-live-words.ts";
import { outsideAsked } from "./outside-tool-words.ts";
import { KEY_HOST_CAPS, envHandles, keyReadHost, keySendOf } from "./key-target.ts";
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

const VERBS = new Set([
  "send",
  "create",
  "add",
  "update",
  "delete",
  "remove",
  "post",
  "archive",
  "edit",
  "change",
  "set",
  "invite",
  "share",
  "schedule",
  "book",
  "cancel",
  "close",
  "open",
  "reply",
  "forward",
  "upload",
  "move",
  "rename",
  "assign",
  "complete",
  "resolve",
  "mark",
  "merge",
  "publish",
  "write",
  "make",
  "start",
  "stop",
  "approve",
  "reject",
  "submit",
  "save",
  "log",
  "fill",
  "attach",
  "replace",
  "pause",
  "resume",
  "enable",
  "disable",
  "connect",
  "disconnect",
  "transfer",
  "refund",
  "charge",
  "tag",
  "label",
  "star",
  "pin",
  "unpin",
  "react",
  "comment",
  "sync",
]);
const aOrAn = (w: string): string => (/^[aeiou]/i.test(w) ? "an" : "a");

/** Turns the words of a tool or capability name into a short verb phrase a person reads: "send message" becomes "send a message", "create contact" becomes "create a contact". A plural or a phrase that already has its own article is left as it is; a name that does not start with a verb is shown as its words. */
export function verbPhrase(words: string): string {
  const w = words.trim().replace(/\s+/g, " ").toLowerCase();
  const [verb, ...rest] = w.split(" ");
  if (!verb || rest.length === 0 || !VERBS.has(verb)) return w;
  const noun = rest.join(" ");
  if (
    /^(a|an|the|all|my|your|this|that|any|some)\b/.test(noun) ||
    /s$/.test(rest[rest.length - 1]!) ||
    /\b(to|in|on|for|from|with|of)\b/.test(noun)
  )
    return `${verb} ${noun}`;
  return `${verb} ${aOrAn(noun)} ${noun}`;
}

/** The address a link points at, as a person says it: "example.com". */
/** For a held `chrome_read`: the host, and the whole address as the card shows it (control and bidi characters written out). Null when it is not a web address. */
export function webReadParts(input: Obj | undefined): { host: string; address: string } | null {
  const url = str(obj(input)["url"]);
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return { host: u.hostname.replace(/^www\./, ""), address: visibleAddress(url) };
  } catch {
    return null;
  }
}

/** An address as a card shows it: every control, zero-width and bidi-direction character is written out as its code, so it can neither hide nor reorder what is read. */
export function visibleAddress(raw: string): string {
  // every control and format character (Unicode Cc and Cf: bidi marks and overrides, zero-width, the Arabic letter mark, tag characters), unassigned code points, lone surrogates, combining and enclosing marks, line and
  // paragraph separators, private-use characters and variation selectors is written out as its code, so none of them can hide, combine with or reorder what is read
  return raw.replace(
    /[\p{Cc}\p{Cf}\p{Cn}\p{Cs}\p{Mn}\p{Me}\p{Zl}\p{Zp}\p{Co}\u180e\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu,
    (c) => {
      const code = c.codePointAt(0) ?? 0;
      return `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
    },
  );
}

export function hostOfLink(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

/** Modules a person has no word for: a step in one of these never reads "in <module>". */
const INTERNAL_SCOPES: ReadonlySet<string> = new Set([
  "engine",
  "gate",
  "automations",
  "computers",
  "connectors",
  "agents",
  "kernel",
  "host",
  "memory",
  "providers",
  "browser",
  "watches",
]);

const OLD_WANTS: Record<string, string> = {
  "chat.message_person": "send a message to a teammate",
  "engine.mcp.call": "use an outside tool",
  "engine.mcp.read": "read from an outside tool",
  "files.write": "edit",
  "files.create": "create",
  "files.delete": "delete",
  "files.move": "move",
  "files.rename": "rename",
  "files.folder.create": "create the folder",
  "records.update": "change",
  "records.create": "add a record",
  "records.delete": "delete",
  "mail.send": "send an email",
  "inbox.reply": "send a reply",
  "twilio.send": "send a text",
  "telephony.sms.send": "send a text",
  "stripe.refund.create": "refund a payment",
  "calendar.create_event": "add a calendar event",
  "calendar.update_event": "change a calendar event",
  "calendar.delete_event": "delete a calendar event",
  "git.push": "send your code changes",
  "git.commit": "save your changes to the repository",
  "sites.promote": "put the site live",
  "engine.crew.merge": "add a teammate's code changes to yours",
  "engine.crew.push": "send a teammate's code changes",
};
/** What a card says after "wants to": the older short words where a subject follows ("delete Q4 pricing.docx"), else the table of every held capability. */
export const WANTS: Record<string, string> = { ...GONE_PHRASES, ...HOLD_PHRASES, ...OLD_WANTS };

/** A step with no entry of its own, in plain words: "tasks.create" is "create a task", "calendar.add_guest" is "add a guest on calendar", never the capability's own name. */
export function capPhrase(cap: string): string {
  const parts = cap.split(".").filter(Boolean);
  const action = (parts[parts.length - 1] ?? cap).replace(/[_-]+/g, " ");
  const scope = parts.length > 1 && !INTERNAL_SCOPES.has(parts[0]!) ? parts[0]!.replace(/[_-]+/g, " ") : "";
  const single = scope.replace(/ies$/, "y").replace(/s$/, "");
  const [verb, ...rest] = action.split(" ");
  if (verb && VERBS.has(verb) && rest.length === 0 && single) return verbPhrase(`${verb} ${single}`);
  const phrase = verbPhrase(action);
  return scope ? `${phrase} in ${scope}` : phrase;
}

/** Steps whose words depend on what they carry: opening a link names the site. */
/** An edit of a task waits because it puts the task where more people see it, because it changes the words of a request, or for both. Null: it moves nothing, so the words are the reason. */
function taskMove(cap: string, input: Obj, task: string): string | null {
  if (cap !== "tasks.update" || !(input["recordId"] || obj(input["fields"])["project"] || input["parentTaskId"])) return null;
  const words = ["title", "summary", "why", "blocks"].some((k) => input[k] !== undefined);
  return words ? `change the words of ${task} and put it where more people may see it` : `put ${task} where more people see it`;
}

/** "invite ann@example.com to the Space as a Member": who may come in, as what, and whether something is shared with them at once. Null for a role only its own name can say. */
function inviteWords(input: Obj): string | null {
  const role = { rol_member: "a Member", rol_guest: "a Guest" }[String(input["role"])];
  if (!role) return null;
  const who = typeof input["email"] === "string" && input["email"] ? visibleAddress(input["email"]) : "anyone who gets the link";
  const things = ["groups", "agents", "projects", "channels"].reduce((n, k) => n + (Array.isArray(input[k]) ? (input[k] as unknown[]).length : 0), 0);
  return `invite ${who} to the Space as ${role}${things > 0 ? `, and share ${things} ${things === 1 ? "thing" : "things"} with them` : ""}`;
}

const PUSH_WHY: Record<string, string> = {
  forced: "replacing earlier work, which can be lost",
  delete: "deleting a branch or tag",
  tag: "adding a tag",
  other: "changing something that is no branch",
  jobs: "changing its automatic jobs",
  unknown: "and Vyre could not check if earlier work is lost",
  public: "which anybody can read",
};
/** "push to northwind/site, overwriting history": what a GitHub approval is for, from the repository and a closed list of reasons. Null when only the plain phrase fits. */
function githubWords(input: Obj): string | null {
  const repo = str(input["repo"]);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return null;
  if (input["action"] === "read") return `use your GitHub to open ${repo} in this chat`;
  const given = Array.isArray(input["reasons"]) ? (input["reasons"] as unknown[]) : [];
  const why = Object.keys(PUSH_WHY).filter((r) => given.includes(r)).map((r) => PUSH_WHY[r]);
  return why.length > 0 ? `push to ${repo}, ${why.join(", ")}` : null;
}

export function wantsFromInput(cap: string, input: Obj | undefined, tables?: TableNames, empties?: Emptied): string | null {
  const move = taskMove(cap, obj(input), "a private task");
  if (move) return move;
  // which tool and whose, never only "use an outside tool"
  const outside = outsideAsked(cap, obj(input));
  if (outside) return outside;
  if (cap === "github.me.approve") return githubWords(obj(input));
  if (cap === "members.invites.create") return inviteWords(obj(input));
  // one action narrows a chat and opens it again: the card says which
  if (cap === "threads.set_reach") return obj(input)["reach"] === "project" ? "let everyone in the project read this chat" : "let only some people read this chat";
  if (cap === "schema.apply") return tableWords(input, visibleAddress, tables, empties);
  // held for its words and not for a server: the card says a skill is added
  if (["skills.save", "skills.add", "skills.mine.add"].includes(cap) && !skillBringsServers(input)) return "add a skill";
  if (["files.create", "files.rename", "files.move"].includes(cap) && isSkillFile(input?.["name"])) return "add a skill";
  if (cap === "devices.revoke" && input?.["andLetIn"] === true) return "sign a device out, and every device it let in";
  if (cap === "contacts.address.set_primary") return "make another saved address the main one of a contact";
  if (cap === "contacts.address.add")
    return `add ${visibleAddress(String(input?.["value"] ?? "an address")).slice(0, 200)} to a saved contact${input?.["primary"] === true ? " as the main one" : ""}`;
  // a new address on a saved record: the card shows where the next mail to that contact would go
  if (["records.update", "records.update_many", "records.bulk_upsert"].includes(cap)) {
    const put = [...new Set(addressesIn(JSON.stringify([input?.["patch"], input?.["items"], input?.["rows"]]).slice(0, 20_000)))];
    if (put.length === 0) return null;
    return `put ${put.slice(0, 3).map(visibleAddress).join(", ")}${put.length > 3 ? ` and ${put.length - 3} more` : ""} on a saved record`;
  }
  // a test read sends a Vault key: the card names the key and the one host it would go to
  // the card names the key from the server's own reading (automations.key_hosts.pending); this fallback names only the host, never what the agent wrote for the key
  if (cap === "automations.try_read") {
    const host = keyReadHost(input);
    return host ? `send a key to ${host}` : "send a key to an app";
  }
  // raising the limit of some work: the card says how much more it may spend (the tool for agent work calls runs.budget.set for it, so this is the card for both doors); saving work as an agent says what it makes
  // an app somebody added is held before its card: the ask names the app, so a person knows what they are saying yes to
  if (cap === "vault.connect") {
    const app = visibleAddress(str(obj(input)["service"]).trim()).slice(0, 60);
    return app ? `connect a key to ${app}` : null;
  }
  if (cap === "runs.ops" && obj(input)["action"] === "save_as_agent") return "make an agent from finished work";
  if (cap === "runs.budget.set") {
    const a = obj(input);
    const usd = typeof a["usdMicros"] === "number" ? a["usdMicros"] : undefined;
    const tokens = typeof a["tokens"] === "number" ? a["tokens"] : undefined;
    const parts = [
      ...(usd === undefined ? [] : [`spend up to $${(usd / 1_000_000).toFixed(2)}`]),
      ...(tokens === undefined ? [] : [`use up to ${tokens.toLocaleString("en-US")} tokens (AI usage)`]),
    ];
    return parts.length > 0 && a["clear"] !== true
      ? `let this work ${parts.join(" and ")}`
      : "let this work spend without a limit";
  }
  // the one call for a site's operations: the held actions read as what they do, so a person sees "put back a site's database" and not a call name
  if (cap === "sites.ops") {
    const a = obj(input)["action"];
    if (a === "backup_delete")
      return "delete a backup of the site's database for good, so it can no longer be put back";
    if (a === "job_delete") return "delete a scheduled command and its run history";
    if (a === "worker_remove") return "remove a background program from the site";
    if (a === "backup_download") return "download a copy of the site's whole database";
    if (a === "backup_restore") return "put back a site's database from a backup, replacing what is in it now";
    if (a === "job_create" || a === "job_update") return "schedule a command that runs with the site's keys";
    if (a === "worker_add") return "start a background program that runs with the site's keys";
  }
  // a Vault key given to a site as env: the card names the key, the site and where its code comes from (never a value)
  if (cap.startsWith("sites.") && envHandles(input).length > 0) {
    const keys = envHandles(input).map((h) => h.replace(/^#/, "").replace(/\..*$/, ""));
    const o = obj(input);
    const src = obj(o["source"]);
    const repo = str(src["repo"])
      .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
      .replace(/\.git$/, "");
    const key = keys.length > 1 ? `${keys[0]} and ${keys.length - 1} more` : (keys[0] ?? "a key");
    return `give the key ${key} to the site ${str(o["name"]) || "this site"}, built from ${repo || (src["folderId"] || src["fileId"] || src["path"] ? "uploaded files" : "its source")}`;
  }
  // a site's own keys meeting code from another source: a move to another repo or files, or a preview promoted to production
  if (cap === "sites.preview_promote") return "put the test version of a site live, with the site's keys";
  // what gets built for production on a site that stores keys: which pushes build, deploy on push, the settings
  if (cap === "sites.webhook_set") {
    const follow = obj(input)["follow"];
    if (Array.isArray(follow)) {
      // a branch name is written by whoever wrote the call: cut by characters, then control characters are written out (lib/visible-text.ts, the one escaper)
      const shown = follow
        .filter((x): x is string => typeof x === "string")
        .slice(0, 5)
        .map((x) => visibleText(x, 40));
      const more = follow.length - shown.length;
      return `build previews of pushes to ${shown.join(", ") || "no branches"}${more > 0 ? ` and ${more} more` : ""}, with the site's keys`;
    }
    if (obj(input)["rotate"] === true) return "make a new password between GitHub and this site, which you must then put into GitHub or updates stop";
    if (obj(input)["enabled"] === true) return "switch on builds from GitHub pushes for a site with keys";
  }
  if (cap === "sites.update" && obj(input)["autoDeploy"] === true)
    return "put this site online each time its code changes, with its keys";
  if (cap === "sites.update" && obj(input)["settings"] !== undefined && obj(input)["settings"] !== null)
    return "change the settings of a site that holds keys";
  if (cap.startsWith("sites.") && obj(obj(input)["source"])["repo"] !== undefined && keySendOf(input) === undefined)
    return `give the site's keys to code from ${str(obj(obj(input)["source"])["repo"])
      .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
      .replace(/\.git$/, "")}`;
  // a production deploy of a site that holds keys, with no new source: the branch is not protected, so anyone who can push to it can use the keys
  if (cap === "sites.deploy") return "put a site online that uses saved keys";
  // a call that sends a Vault key to a place it names: the card says which key goes to which host (the key's name, never its value)
  if (KEY_HOST_CAPS.has(cap)) {
    const use = keySendOf(input);
    const name = use ? use.handle.replace(/^#/, "").replace(/\..*$/, "") : "";
    return use && name
      ? `send the key ${name} to ${use.host ?? "an address it could not read"}`
      : "send a key to an app";
  }
  if (cap === "automations.read_link") {
    const url = str(obj(input)["url"]);
    return url ? `open ${hostOfLink(url)}` : "open a link";
  }
  // approving where a Vault key may be sent: the card always names the host, so nobody approves a destination blind (r-review, 19 Nov)
  if (cap === "automations.key_hosts.allow" || cap === "automations.key_hosts.remove") {
    const raw = str(obj(input)["host"]).trim();
    const host = raw === "" ? "" : hostOfLink(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).slice(0, 80);
    if (cap === "automations.key_hosts.allow")
      return host ? `let a key be sent to ${host}` : "let a key be sent to another web address";
    return host ? `stop a key being sent to ${host}` : "stop a key being sent to a web address";
  }
  // what a command would do to what, in the words of the list that holds it; the whole command stands under it
  if (cap === "terminal.run" || cap === "terminal.job.start" || cap === "terminal.command.allow") {
    const says = commandAsks(str(obj(input)["command"]).slice(0, 20_000))?.says;
    if (says) return visibleText(says, 400);
  }
  if (cap === "terminal.file.allow" || cap === "terminal.file.put" || cap === "terminal.file.get") {
    const a = obj(input);
    const path = visibleText(str(a["path"]), 1000);
    const on = str(a["computer"]) ? visibleText(str(a["computer"]), 80) : "your computer";
    return a["direction"] === "put" || cap === "terminal.file.put" ? `put a file from Vyre on ${on}, at ${path}` : `bring ${path} from ${on} into Vyre`;
  }
  // a saved key in a terminal command: the card names the key and shows the whole command, since what was cut could be where the key goes
  if (cap === "terminal.key.allow") {
    const a = obj(input);
    const env = Object.entries(obj(a["env"])).map(([k, v]) => `${k}=${str(v)}`);
    const line = [...env, str(a["command"])].join(" ");
    const keys = [...new Set((line.match(HANDLE) ?? []).map((h) => h.slice(1).replace(/\..*$/, "")))];
    return `use the saved key ${keys.join(" and ") || "it names"} once, in this command: ${visibleText(line, 2000)}`;
  }
  if (cap === "automations.read_docs") return "read the documentation";
  if (cap === "agents.routine.save") return routineWants(obj(input));
  // an agent read of a page it chose itself: the card names the host, then the WHOLE address, so what a person approves is exactly what would be opened (never cut: whatever was cut could be the payload).
  // Control and bidi characters are shown as codes, so they cannot change how the card reads. An address that is not a web address is refused by the read itself and never reaches a card.
  if (cap === "computers.chrome.read") {
    const url = str(obj(input)["url"]);
    let host = "";
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") host = u.hostname.replace(/^www\./, "");
    } catch {
      host = "";
    }
    return host === ""
      ? "read an address that is not a web address"
      : `read a web page on ${host}: ${visibleAddress(url)}`;
  }
  // the file is named beside this line (stands); here, where it goes
  if (cap === "computers.chrome.upload") return `upload a file to ${visibleText(str(obj(input)["site"]), 120) || "a website"}`;
  // "Ada wants to change the Space time zone to Pacific Time": the zone is named in the person's words, not as an id
  if (cap === "spaces.timezone.set") {
    const zone = str(obj(input)["timezone"]);
    return zone && validZone(zone) ? `change the Space time zone to ${zoneName(zone)}` : "change the Space time zone";
  }
  return null;
}

/** The task's title for a held act: "Send a message" only for a message; a read of a link is "Open example.com". */
export function holdTitle(cap: string, input: unknown, actTitle?: string): string {
  const o = outwardOf(cap, input);
  if (o)
    return {
      message: "Send a message",
      email: "Send an email",
      text: "Send a text",
      post: "Post to a chat",
      event: "Add a calendar event",
    }[o.channel];
  const known = wantsFromInput(cap, obj(input)) ?? HOLD_PHRASES[cap] ?? WANTS[cap];
  if (!known && actTitle && actTitle !== "Send a message") return actTitle; // the Gate's own name for the kind of act, unless that is the message one, which this is not
  const w = known ?? (cap === "" ? "do something Vyre can not describe" : capPhrase(cap));
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** The names a held act can say instead of ids: a person by the id or handle the call carries, and the file by its id. Filled by whoever builds the hold; anything missing reads in a plain word. */
export interface HoldNames {
  /** The time of the question, for the next times a routine will run at. */
  now?: number;
  /** The time zone of the person who is asked, for those times. */
  zone?: string;
  people?: Record<string, string>;
  file?: string;
  /** The files an email carries, by name. */
  attachments?: string[];
  /** The Vault key a share hands over, by its name (never a value), and who gets it. */
  key?: string;
  recipient?: string;
  /** Who a removal or a suspension takes out, and who the plan hands their things to. */
  leaver?: string;
  heirs?: string[];
  /** The site a deploy is held for, read as the Space: its name, the branch it builds and the keys it holds (names, never values), and whether its files are uploaded. */
  site?: SiteNames;
  /** The budget card an agent pressed Done on: the goal, and the exact amount its budget would rise to (read from the goal's pending raise, never from the task). */
  raise?: { goal: string; toMicros: number };
  /** The request an agent wants to hand on or take off somebody's list, by its title. */
  request?: string;
  /** Who that request waits for, by name. */
  holder?: string;
  /** The outside app a connector action is held for, read as the Space: the connector's title, the action and the hosts it declares (never a value). */
  connector?: { title: string; action: string; hosts: string[] };
  /** The goal or automation a change is about, by its stored name. */
  own?: string;
  /** The agent that would be changed, and whether only the account that pays for it would be. */
  agent?: { name: string; pays: boolean; itself: boolean };
  /** The agent that would be deleted for good, by name. */
  erase?: string;
  /** The other agent whose routine this is, when the one asking saves it for someone else. */
  routineFor?: string;
  computer?: string;
  /** The agent a computer change keeps there, or stops keeping there. */
  computerAgent?: string;
  /** What an import would do, read from the import itself: how many, of which kind, and from which file. */
  import?: { adds: number; changes: number; one: string; many: string; file?: string; starts?: boolean };
  /** The chat a routine posts in or listens to, as the question may say it. */
  routineChat?: string;
  /** The Space budget a settings change would move, in dollars a month (null: none), read from the setting itself. */
  budget?: { from: number | null; to: number | null };
  /** The page a held write or share is about, and the names of those who can see it already. */
  page?: { name: string; seenBy: string[] };
  /** The file or folder a held move or copy opens to more people, and their names. */
  /** With `change`: they can open it already, and could change it there. */
  opens?: { name: string; to: string[]; change?: boolean };
  /** A person's own setting an agent asks to change: its title, the value asked for, and the value it has now where others may read it. */
  setting?: { label: string; from?: string; to: string };
  /** The tables a change of tables is about, as people see them today. */
  tables?: TableNames;
  /** How many values a change of kind empties, counted when the question was asked. */
  empties?: Emptied;
  /** Who a change of members is about, and the chat, channel, group or project it is in. */
  place?: HoldPlace;
  /** Which saved key a skill would be given and where it would go, read from the skill itself. */
  sends?: KeySend[];
  /** What a new project or task is, field by field. */
  rows?: CardRow[];
  /** The one thing a delete takes away, by its stored name. Missing when a reader of the card may not see it. */
  gone?: string;
}

const listNames = (xs: string[]): string =>
  xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`;

/** "remove Dana from the Space, delete their own keys and private chats and give their things to Noah": who goes, what is gone for good, and who gets the rest. What is lost comes before who gets, so a cut never hides it. */
function removalShort(input: unknown, n: HoldNames): string {
  const plan = Array.isArray(obj(input)["plan"]) ? (obj(input)["plan"] as unknown[]).map(obj) : [];
  const lost = plan.filter((s) => s["action"] === "delete").map((s) => LOST[str(s["kind"])] ?? "some of their things");
  const gone = lost.length > 0 ? `, delete their ${listNames([...new Set(lost)])}` : "";
  const heirs = `give their things to ${n.heirs && n.heirs.length > 0 ? listNames(n.heirs) : "whoever approves"}`;
  return `remove ${n.leaver ?? "a person"} from the Space${gone} and ${heirs}`;
}
const LOST: Readonly<Record<string, string>> = {
  vault_mine: "own keys",
  private_chats: "private chats",
  memory_from_you: "memories",
  agents: "agents",
  automations: "automations",
  routines: "routines",
};

const OFF_LIST: Readonly<Record<string, string>> = {
  "tasks.delegate": "hand on",
  "tasks.delete": "delete",
  "tasks.archive": "put away",
  "tasks.snooze": "put off",
  "tasks.dependencies.add": "hold back",
  "tasks.update": "reword",
};

/** What a held act is after "<agent> wants to": from the real input, who and what. "message Noah Berg", "email alina@example.com", "text +14155550123", "share Q4 pricing.docx with a link for someone outside the Space". */
/** Every change the call makes to a computer, each in words. */
function computerWants(i: Record<string, unknown>, name?: string, agent = "an agent"): string {
  const of = name ? `the computer "${name}"` : "a computer";
  const pin = obj(i["pinAgent"]);
  const parts = [
    typeof i["nickname"] === "string" && i["nickname"].trim() !== "" ? `rename ${of} to "${visibleText(i["nickname"], 40)}"` : i["nickname"] !== undefined ? `take the given name off ${of}` : "",
    typeof i["maxTurns"] === "number" ? `let ${of} take ${i["maxTurns"]} answers at once` : "",
    typeof i["maxAgentComputers"] === "number" ? `let ${of} hold ${i["maxAgentComputers"]} agent computers` : "",
    i["drain"] === true ? `stop new work on ${of}` : i["drain"] === false ? `let ${of} take new work again` : "",
    pin["agentId"] !== undefined ? `${pin["pinned"] === false ? "stop keeping" : "keep"} ${agent} on ${of}` : "",
  ];
  // the computer is named once; what follows says "it"
  return parts.filter(Boolean).map((part, at) => (at === 0 ? part : part.replace(of, "it"))).join(" and ") || `change ${of}`;
}

export function holdShort(cap: string, input: unknown, n: HoldNames = {}): string {
  const moved = n.place ? placeShort(cap, input, n.place) : null;
  if (moved) return moved;
  const own = ownShort(cap, obj(input), n.own, n.zone);
  if (own) return own;
  if (cap === "import.commit" && n.import) {
    const { adds, changes, one, many, file, starts } = n.import;
    const some = (k: number): string => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
    const what = [adds || !changes ? `add ${some(adds)}` : "", changes ? `change ${adds ? changes.toLocaleString("en-US") : some(changes)}` : ""];
    return `${what.filter(Boolean).join(" and ")}${file ? ` from ${file}` : ""}${starts ? " and start automations" : ""}`;
  }
  if (cap === "tasks.transition" && n.raise) return `raise ${n.raise.goal}'s budget to $${(n.raise.toMicros / 1_000_000).toFixed(2)}`;
  const move = n.request ? taskMove(cap, obj(input), `"${n.request}"`) : null;
  if (move) return move;
  const off = cap === "tasks.transition" ? (obj(input)["to"] === "canceled" ? "cancel" : "close") : OFF_LIST[cap];
  if (off && (n.request || off === "cancel")) return `${off} ${n.request ? `"${n.request}"` : "a request"}, which waits for ${n.holder ?? "somebody else"}`;
  const o = outwardOf(cap, input);
  if (o) {
    const people = n.people ?? {};
    const who = o.to
      .map((r) =>
        r.kind === "person"
          ? (people[r.id ?? ""] ?? r.name ?? "a teammate")
          : r.kind === "thread"
            ? "this chat"
            : r.kind === "phone"
              ? (r.address ?? "")
              : posesAsAddress(r)
              ? r.address!
              : (r.name ?? r.address ?? ""),
      )
      .filter((x) => x !== "");
    if (o.channel === "message") return `message ${who[0] ?? "a teammate"}`;
    if (o.channel === "email") return who.length > 0 ? `email ${listNames(who)}` : "send an email";
    if (o.channel === "text") return who.length > 0 ? `text ${listNames(who)}` : "send a text";
    if (o.channel === "post")
      return who[0] === "this chat" || who.length === 0 ? "post in this chat" : `post in ${who[0]}`;
    return "add a calendar event";
  }
  if (n.opens) return `${cap === "files.copy" ? "copy" : cap === "files.restore" ? "bring back" : "move"} “${n.opens.name}” to where ${listNames(n.opens.to)} can ${n.opens.change ? "change" : "open"} it`;
  // a saved key for a skill: the card names the key and where it would go, so nobody says yes to an address they were not shown
  const sends = n.sends ? keySendWords(n.sends) : null;
  if (sends) return sends;
  if (n.page) {
    const { name, seenBy } = n.page;
    const to = str(obj(input)["access"]);
    if (cap === "sites.publish" || to === "public" || to === "password") return `put the page “${name}” on the web`;
    if (to === "space") return `open the page “${name}” to everyone in the Space`;
    if (seenBy.length > 0) return `change the page “${name}”, which ${listNames(seenBy)} can see`;
  }
  if (cap === "members.suspend" && n.leaver) return `suspend ${n.leaver}, so they can not get in`;
  if (cap === "members.remove") return removalShort(input, n);
  if (cap === "vault.share" || cap === "access.share") {
    const sub = obj(obj(input)["subject"]);
    const kind = str(sub["kind"]);
    const who =
      n.recipient ??
      (kind === "agent" ? "an agent" : kind === "group" ? "a group" : kind === "person" ? "a teammate" : "someone");
    const res = str(obj(obj(input)["resource"])["type"]);
    if (res === "vault_item" || res === "vault_folder")
      return `share ${res === "vault_folder" ? "a Vault folder" : n.key ? `the key ${n.key}` : "a Vault key"} with ${who}`;
  }
  // an agent asks to change the setting of the very person who is asked: what it is now and what it would be
  if (cap === "settings.set" && n.setting) {
    const v = n.setting;
    return `change your ${v.label.charAt(0).toLowerCase()}${v.label.slice(1)}${v.from ? ` from ${v.from}` : ""} to ${v.to}`;
  }
  // a production deploy held for a person: the reason for this hold, with the site's branch and the keys' names. Uploaded files are held for being other files; a repo for the branch that anyone who can push to can use.
  // the Space's monthly budget: the old and the new figure, so nobody approves a change to the limit on agent spend blind
  if ((cap === "settings.set_space" || cap === "settings.reset_space") && n.budget) {
    const fig = (d: number | null): string => (d === null ? "no limit" : `$${Number.isInteger(d) ? d : d.toFixed(2)} a month`);
    return `change the Space budget from ${fig(n.budget.from)} to ${fig(n.budget.to)}`;
  }
  const live = siteLiveWords(cap, input, n.site);
  if (live) return live;
  if (cap === "sites.deploy" && n.site && !obj(obj(input)["source"])["repo"]) {
    const keys = n.site.keys.length > 0 ? listNames(n.site.keys) : "its keys";
    // a card made over a commit says which: the yes deploys that commit
    const sha = obj(input)["commit"];
    const at = typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? ` at ${sha.slice(0, 7)}` : "";
    return n.site.upload
      ? `deploy the files now in ${n.site.name}, which holds ${keys}`
      : `deploy ${n.site.name}${at}: anyone who can push to ${n.site.branch || "its branch"} can use ${keys}${(n.site.access ?? "private") === "private" ? ". Protect the branch to deploy without asking" : ""}`;
  }
  if (cap === "sites.webhook_set" && n.site && obj(input)["rotate"] === true)
    return `make a new password between GitHub and ${n.site.name}, which you must then put into GitHub or updates stop`;
  if (cap === "connectors.run" && n.connector) {
    const hosts = n.connector.hosts.length > 0 ? listNames(n.connector.hosts) : "its declared hosts";
    return `run ${n.connector.action} in ${n.connector.title}, which sends to ${hosts}`;
  }
  if (cap === "agents.update" && n.agent) {
    const { name, pays, itself } = n.agent;
    return pays ? `change which account pays for ${itself ? "it" : name}` : itself ? "change its own settings" : `change ${name}`;
  }
  if (cap === "agents.delete_for_good" && n.erase) return `delete ${n.erase} for good`;
  if (cap === "machines.set") return computerWants(obj(input), n.computer, n.computerAgent);
  if (cap === "agents.routine.save") return routineWants(obj(input), n.routineFor, n.now, n.zone, n.routineChat);
  if (cap === "files.share_external") return `share ${n.file ?? "a file"} with a link for someone outside the Space`;
  const w =
    wantsFromInput(cap, obj(input), n.tables, n.empties) ?? HOLD_PHRASES[cap] ?? WANTS[cap] ?? (cap === "" ? "do something Vyre can not describe" : capPhrase(cap));
  const named = n.file && cap.startsWith("files.") ? w.replace(/\b(a|the) file$/, n.file) : w;
  if (named !== w) return named;
  // a bare verb ("change", "edit") says nothing alone: name what it acts on from the capability's own scope ("change a record", "edit a file")
  const parts = cap.split(".");
  const scope =
    parts.length > 1 && !INTERNAL_SCOPES.has(parts[0]!)
      ? parts[0]!.replace(/[_-]+/g, " ").replace(/ies$/, "y").replace(/s$/, "")
      : "";
  if (/\s/.test(w) || !scope) return w;
  return scope === "file" && n.file ? `${w} ${n.file}` : `${w} ${aOrAn(scope)} ${scope}`;
}

/** The one sentence every surface says for a held act an agent asked for: the card, the footer under the ask, the top bar and the task. No "Approve:" in front. */
export const holdSentence = (agent: string, cap: string, input: unknown, n: HoldNames = {}): string =>
  `${agent} wants to ${holdShort(cap, input, n)}`;
