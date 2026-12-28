// An archived project can only be read (lead, 22 Dec 2026). The door asks this once for every call that would change something: does it touch the project itself, or anything inside it (project-above.ts knows what can be inside)?
// It looks at every id the call names, wherever it stands in the input, so a new field or a list needs nothing here. test/archived-names.test.ts goes red when an action names a kind of thing nobody decided about.
// Then the answer is no, for people and agents alike, so no single handler can forget it. Reads never come here, and nothing is noted on the chats and tasks, so bringing the project back opens everything as it was.
// An agent at work in a chat of the project changes nothing anywhere: its work belongs to the project too. What the host itself writes down (a turn that ended, a chat's own bookkeeping) is not asked here.
import type { CtxSeed } from "../invoke.ts";
import { isHostService } from "../../../lib/trust.ts";
import { type ProjectAbove, type Ref, refOf } from "./project-above.ts";

/** What still works in an archived project: bringing it back, who may read it, a person's own place in a list, stopping what runs, reporting a problem to the company, and erasing what the law wants gone. */
export const STILL_WORKS: ReadonlySet<string> = new Set([
  "projects.archive",
  "projects.unarchive",
  "projects.members.set",
  "projects.members.remove",
  "projects.unshare_out",
  "threads.mark_read",
  "threads.mark_unread_from",
  "threads.follow",
  "threads.leave",
  "threads.members.remove",
  "threads.remove_agent",
  "threads.outside_agent.remove",
  "threads.erase",
  "channels.leave",
  "channels.members.remove",
  "channels.agents.remove",
  "channels.stream_prefs.set",
  "channels.erase",
  "engine.stop",
  "engine.stop_all",
  "engine.interrupt",
  "engine.pause",
  "engine.drop_queued",
  "engine.move_to_background",
  "engine.helpers.stop_all",
  "engine.subagent.stop",
  "engine.incident.open",
  "runs.stop",
  "gate.deny",
  "files.star",
  "stars.toggle",
  "follows.toggle",
  "files.revoke_external",
  "mounts.open",
  "previews.render",
  "sites.chat_viewing",
  "sync.push",
  "sync.doc.close",
  "terminal.close",
  "terminal.interrupt",
  "terminal.give_back",
  "terminal.job.stop",
  "huddles.leave",
  "huddles.mute",
  "huddles.signal",
  "huddles.heard",
  "huddles.speaking",
  "scheduler.cancel",
  "automations.stop",
  "sites.stop",
  "sites.service_stop",
  "sites.deploy_cancel",
  "sites.job_cancel",
  "mounts.pause",
  "goals.stop",
  "goals.pause",
  "engine.crew.stop",
  "gate.expire",
  "gate.grants.take",
  "gate.grants.give_back",
  "records.page_prefs.set",
  "threads.fold",
  "watchdog.rules.remove",
  "runs.erase",
  "chat.transcript.purge",
]);
const STILL_WORKS_IN = ["access.", "members.invites.", "state.", "notifications.", "governance."];
const stillWorks = (cap: string): boolean =>
  STILL_WORKS.has(cap) || STILL_WORKS_IN.some((start) => cap.startsWith(start));
/** Offline work comes in as one call that holds many. Each of them is asked by itself, so what one of them says does not count for the whole. */
const HOLDS_OTHERS = new Set(["sync.push"]);

/** Fields that name what a call reads, answers or comes from, or that hold words. What stands there is not written to. */
const ONLY_NAMED: ReadonlySet<string> = new Set([
  "attachments",
  "source",
  "sourceRef",
  "sourceThreadId",
  "replyTo",
  "mentionedIn",
  "mediaFileIds",
  "templateFileId",
  "documentId",
  "logoFileId",
  "skipFileIds",
  "skipThreadIds",
  "objectRef",
  "link",
  "ref",
  "retriesThread",
  "follows",
  "dependsOn",
  "dependsOnThreads",
  "eventRunId",
  "forRun",
  "on",
  "body",
  "text",
  "title",
]);
/** Named as where it comes from, but written to later: a goal reports in the chat it was made from. */
const WRITES_BACK: Readonly<Record<string, string>> = { "goals.create": "sourceThreadId" };
/** The same for one action: what it takes something from. It counts as read even when it is what the action is about. */
export const TAKES_FROM: Readonly<Record<string, readonly string[]>> = {
  "chat.share": ["threadId", "messageId"],
  "google.drive.upload_file": ["fileId"],
  "ms.drive.upload_item": ["fileId"],
  "dropbox.files.upload": ["fileId"],
  "vault.import": ["fileId"],
  "contacts.suppression.import": ["fileId"],
};
/** Who a record is about can ask for it to be gone, or kept for a court, whatever project sits on it. */
export const ON_THE_RECORD_ITSELF: ReadonlySet<string> = new Set([
  "records.delete",
  "records.restore",
  "records.purge",
  "records.hold",
  "records.release_hold",
]);

export interface ArchivedDeps {
  /** what hangs under which project */
  over: ProjectAbove;
  /** May the caller, and the person an agent works for, see this at all? */
  sees(what: { type: string; id: string }, seed: CtxSeed): boolean;
}
export interface ArchivedGuard {
  /** the archived project this call would change, or null */
  check(a: {
    cap: string;
    input: unknown;
    resource: { type: string; id: string | null } | null;
    seed: CtxSeed;
  }): string | null;
}

export function createArchivedGuard(d: ArchivedDeps): ArchivedGuard {
  const { rows, above, projectsOver } = d.over;

  const isResource: ReadonlySet<string> = new Set(["project", "channel", "task", "run", "file", "folder", "record"]);
  /**
   * May the caller see this? A closed project does not tell an outsider that it is there: what the caller may not see is left to the action, which answers as for one that does not exist.
   * A closed chat was already changed for one that is not there (gateway/unseen-ids.ts). What is no resource of its own is seen by whoever sees what it hangs on.
   */
  const known = (r: Ref, seed: CtxSeed): boolean =>
    r.kind === "thread" ||
    (isResource.has(r.kind) ? d.sees({ type: r.kind, id: r.id }, seed) : above(r).some((up) => known(up, seed)));

  return {
    check({ cap, input, resource, seed }) {
      // the host asks a module something in the caller's name (consumers.ts), often only whether they may see a chat: what the module then does through an action is asked for that action
      if (isHostService(seed.principal) || cap.startsWith("host.hook.") || stillWorks(cap)) return null;
      // stopping or bringing back writes through other actions: they belong to it
      const from = (seed.depth ?? 0) > 0 ? seed.callerCap : undefined;
      if (from !== undefined && stillWorks(from) && !HOLDS_OTHERS.has(from)) return null;
      const archived = new Set(
        rows("projects_archived", "SELECT projectId FROM projects_archived").map((r) => r["projectId"]),
      );
      if (archived.size === 0) return null;

      const takes = new Set(TAKES_FROM[cap] ?? (cap === "files.copy" && has(input, "toFolderId") ? ["fileId"] : []));
      const refs = new Map<string, Ref>();
      const taken = new Set<string>();
      const note = (value: unknown): void => {
        const r = refOf(value);
        if (r !== null && !(r.kind === "record" && ON_THE_RECORD_ITSELF.has(cap))) refs.set(r.id, r);
      };
      const walk = (value: unknown, top: boolean): void => {
        if (typeof value === "string") note(value);
        else if (Array.isArray(value)) for (const v of value) walk(v, false);
        else if (value !== null && typeof value === "object")
          for (const [name, v] of Object.entries(value)) {
            if (top && takes.has(name)) taken.add(String(v));
            else if (!ONLY_NAMED.has(name) || WRITES_BACK[cap] === name) walk(v, false);
          }
      };
      walk(input, true);
      if (resource !== null && resource.id !== null && !taken.has(resource.id)) note(resource.id);
      if (seed.principal.kind === "agent" && seed.thread !== undefined) note(seed.thread);
      // one at a time: a search over a long list together stops before its end
      for (const r of refs.values()) {
        const project = projectsOver([r]).find((id) => archived.has(id));
        if (project !== undefined && known(r, seed)) return project;
      }
      return null;
    },
  };
}

const has = (input: unknown, field: string): boolean =>
  input !== null && typeof input === "object" && typeof (input as Record<string, unknown>)[field] === "string";
