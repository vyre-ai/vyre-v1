// Test harness for the inbox handlers: an in-memory database, a recording ctx, and scripted stand-ins for the capabilities this module calls (contacts.resolve,
// contacts.route_owner, contacts.address.*, records.get/create/search, tasks.create, follows.toggle, mail.message.get, mail.mailbox.list, telephony.number.list,
// meetings.list, access.groups.list). Every call is checked against the frozen input schema of its capability, as the invoke pipeline would, and the stand-ins
// answer in the frozen output shape. Access is open unless a test denies a resource.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registry } from "../../../generated/registry.ts";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { registerStateKind } from "../../../host/src/seams/state.ts";
import { validate } from "../../../packages/contracts/src/jsonschema.ts";
import type { InboxCtx } from "../projections.ts";
import { ensure } from "../projections.ts";
import { conversationKind } from "../state.ts";

/** The `state` module's tables, made the way the host makes them: by that module's own migration. */
const STATE_MIGRATIONS = fileURLToPath(new URL("../../state/migrations/", import.meta.url));

export const NOW = 1_760_000_000_000;
export const HOUR = 3_600_000;

export interface Contact {
  id: string;
  type: "contact" | "company";
  name: string;
  emails: string[];
  phones: string[];
  /** unsure matches: a sender on this domain is offered, never filed */
  domain?: string;
  owner?: string;
  /** the company record this contact belongs to */
  company?: string;
  /** Do not contact is set */
  dnd?: boolean;
  deliverability?: "good" | "risky" | "bounced" | "complained";
  /** a draft reply waits for this contact */
  draft?: boolean;
}
export interface Emitted {
  name: string;
  subject: string;
  payload: Record<string, unknown>;
  vis?: string | undefined;
}
export interface Called {
  cap: string;
  input: Record<string, unknown>;
}
export interface Mailbox {
  id: string;
  kind: "personal" | "shared" | "agent" | "service";
  address: string;
  title: string;
  provider: "google" | "microsoft" | "imap" | "inbound_only";
  privacy: "private" | "space" | "people";
  state: "pending" | "syncing" | "paused" | "error" | "disconnected";
}
export interface Mail {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  /** the name in the From line ("Ulric Khan"), when the mail carries one */
  fromName?: string;
  to: string[];
  cc?: string[];
  attachments?: { attachmentId: string; name: string; mime: string; size: number; fileId?: string }[];
  body?: string;
  at?: number;
  mailboxId?: string;
  role?: "started" | "to" | "cc" | "added_later" | "none";
}

export interface HarnessOptions {
  principal?: InboxCtx["principal"];
  /** the Space's people (access.principals.list answers them); the caller is one of them when this is left out */
  people?: string[];
  contacts?: Contact[];
  mailboxes?: Mailbox[];
  numbers?: {
    id: string;
    e164: string;
    state: "pending" | "active" | "released";
    capabilities: ("voice" | "sms" | "mms")[];
  }[];
  mail?: Mail[];
}

export function harness(opts: HarnessOptions = {}) {
  const emitted: Emitted[] = [];
  const called: Called[] = [];
  const contacts = new Map<string, Contact>(
    (opts.contacts ?? []).map((c) => [c.id, { ...c, emails: [...c.emails], phones: [...c.phones] }]),
  );
  const mailboxOwners = new Map<string, string>();
  const mail = new Map<string, Mail>((opts.mail ?? []).map((m) => [m.id, m]));
  const added = new Map<string, { contactId: string; value: string }>();
  const denied = new Set<string>();
  /** resources a person cannot open, for the checks made on their own grants (ctx.mayAll) */
  const hidden = new Map<string, Set<string>>();
  const state = { conversationsUnknown: false };
  const meetings: Record<string, unknown>[] = [];
  const groups: { id: string; name: string }[] = [];
  let mailboxes: Mailbox[] = opts.mailboxes ?? [];
  let numbers = opts.numbers ?? [];
  let clock = NOW;
  let serial = 0;
  let taskFails = false;
  let mailGetFails = false;
  let meetingsFail = false;

  const record = (c: Contact) => ({
    id: c.id,
    type: c.type,
    version: 1,
    label: 0,
    fields: {
      name: c.name,
      ...(c.emails[0] ? { email: c.emails[0] } : {}),
      ...(c.phones[0] ? { phone: c.phones[0] } : {}),
      ...(c.company ? { company: c.company } : {}),
      ...(c.dnd ? { pref_do_not_contact: true } : {}),
      ...(c.deliverability ? { deliverability: c.deliverability } : {}),
    },
    createdAt: NOW,
    updatedAt: NOW,
    holds: 0,
  });
  const candidate = (c: Contact, via: "address" | "phone" | "name", score: number) => ({
    recordId: c.id,
    type: c.type,
    name: c.name,
    via,
    score,
  });

  // a real SQLite behind the host's own table guard, with the state module's tables: what a booted server has, so the Inbox's per-person state runs through the same seam
  const raw = openDb(":memory:");
  for (const f of readdirSync(STATE_MIGRATIONS).sort()) raw.exec(readFileSync(`${STATE_MIGRATIONS}${f}`, "utf8"));
  registerStateKind(raw, conversationKind);
  const people = opts.people ?? [(opts.principal ?? { id: "usr_maya01" }).id];
  const ctx: InboxCtx = {
    // as the pipeline hands it over: mail asked for the link from inside its own capability
    depth: 1,
    callerModule: "mail",
    space: "spc_inbox",
    principal: opts.principal ?? { kind: "person", id: "usr_maya01" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => clock,
    db: scopedDb("inbox", raw, "0123456789abcdef0123456789abcdef"),
    // each person on their own grants (the host's mayAll): the shared inbox is open to everyone unless a test hides it from one person
    mayAll(who: readonly string[], _action: unknown, resource: { type: string; id: string | null }) {
      return who.every(
        (p) => !denied.has(`${resource.type}:${resource.id}`) && !hidden.get(p)?.has(`${resource.type}:${resource.id}`),
      );
    },
    emit(name, subject, payload, o) {
      emitted.push({ name, subject, payload: payload as Record<string, unknown>, vis: o?.vis });
      return null;
    },
    authorize(_action, resource) {
      // the real kernel knows nothing of a conversation with no record above it: not_found, and the Inbox's own reasons decide (views.ts canSee)
      if (state.conversationsUnknown && resource.type === "conversation")
        return { effect: "deny", reason: "not_found", decisionId: "dec_test" };
      const effect = denied.has(`${resource.type}:${resource.id}`) ? "deny" : "allow";
      return { effect, reason: effect, decisionId: "dec_test" };
    },
    async call(cap, input) {
      const body = input as Record<string, unknown>;
      called.push({ cap, input: body });
      // nothing is on legal hold unless a test says so
      if (cap === "host.hook.call.governance.on_hold") return { held: [], overridden: false };
      const misfit = contractErrors(cap, "in", body);
      if (misfit.length) throw new Error(`${cap} was called with input its contract refuses: ${misfit.join("; ")}`);
      const trace = ctx.trace.traceId;
      switch (cap) {
        case "contacts.resolve": {
          const email = typeof body.email === "string" ? body.email : undefined;
          const phone = typeof body.phone === "string" ? body.phone : undefined;
          const sure = [...contacts.values()]
            .filter((c) => (email && c.emails.includes(email)) || (phone && c.phones.includes(phone)))
            .map((c) => candidate(c, email ? "address" : "phone", 1));
          const domain = email?.split("@")[1];
          const unsure = [...contacts.values()]
            .filter(
              (c) =>
                !sure.some((s) => s.recordId === c.id) &&
                ((domain && c.domain === domain) ||
                  (typeof body.name === "string" && c.name.toLowerCase() === body.name.toLowerCase())),
            )
            .map((c) => candidate(c, domain && c.domain === domain ? "address" : "name", 0.5));
          return { sure, unsure };
        }
        case "contacts.route_owner": {
          const c = typeof body.contactId === "string" ? contacts.get(body.contactId) : undefined;
          if (c?.owner) return { ownerId: c.owner, via: "owner" };
          const boxOwner = typeof body.mailboxId === "string" ? mailboxOwners.get(body.mailboxId) : undefined;
          return boxOwner
            ? { ownerId: boxOwner, via: "shared_inbox", mailboxId: body.mailboxId }
            : { via: "shared_inbox" };
        }
        case "contacts.address.add": {
          const c = contacts.get(String(body.contactId));
          if (!c) throw fail("validation.not_found", trace);
          const v = String(body.value);
          if (c.emails.includes(v) || c.phones.includes(v)) throw fail("validation.duplicate", trace);
          const id = `adr_${++serial}`;
          if (body.kind === "email") c.emails.push(v);
          else if (body.kind === "phone") c.phones.push(v);
          added.set(id, { contactId: c.id, value: v });
          return { address: { id, contactId: c.id, kind: body.kind, value: v, primary: false, verified: false } };
        }
        case "contacts.address.remove": {
          const a = added.get(String(body.addressId));
          const c = a ? contacts.get(a.contactId) : undefined;
          if (!a || !c) throw fail("validation.not_found", trace);
          c.emails = c.emails.filter((e) => e !== a.value);
          c.phones = c.phones.filter((e) => e !== a.value);
          added.delete(String(body.addressId));
          return { removed: true };
        }
        case "contacts.address.list": {
          const c = contacts.get(String(body.contactId));
          return {
            addresses: [
              ...(c?.emails ?? []).map((v) => ({ kind: "email", value: v })),
              ...(c?.phones ?? []).map((v) => ({ kind: "phone", value: v })),
            ].map((a, i) => ({ id: `adr_x${i}`, contactId: c?.id, primary: i === 0, verified: true, ...a })),
          };
        }
        case "records.get": {
          const c = contacts.get(String(body.recordId));
          if (!c || c.type !== body.type) throw fail("validation.not_found", trace);
          return { record: record(c) };
        }
        case "records.create": {
          const f = (body.fields ?? {}) as Record<string, unknown>;
          const c: Contact = {
            id: `rec_new${++serial}`,
            type: body.type === "company" ? "company" : "contact",
            name: String(f.name),
            emails: typeof f.email === "string" ? [f.email] : [],
            phones: typeof f.phone === "string" ? [f.phone] : [],
          };
          contacts.set(c.id, c);
          return { record: record(c) };
        }
        case "records.search": {
          const q = String(body.q).toLowerCase();
          return {
            rows: [...contacts.values()]
              .filter((c) => c.type === body.type && c.name.toLowerCase().includes(q))
              .map(record),
          };
        }
        case "tasks.create": {
          if (taskFails) throw fail("internal.unavailable", trace);
          return {
            task: {
              id: `tsk_${++serial}`,
              kind: "work",
              title: body.title,
              state: "todo",
              blocked: false,
              blocks: [],
              actions: [],
              assigned: body.assigned,
              fileIds: [],
              dependsOn: [],
              followers: [],
              workingNotes: {},
              reviewLoops: 0,
              createdBy: ctx.principal.id,
              createdAt: NOW,
              updatedAt: NOW,
            },
          };
        }
        case "projects.files_folder":
          return { folderId: `fld_${String(body.recordId).replace(/^rec_/, "")}` };
        case "files.copy": {
          if (String(body.fileId) === "fil_secret") throw fail("permission.no_grant", trace);
          return { file: { fileId: `fil_copy${++serial}`, folderId: body.toFolderId, name: body.name ?? "copy" } };
        }
        case "mail.attachment.save": {
          if (String(body.attachmentId) === "a_secret") throw fail("permission.no_grant", trace);
          return { fileId: `fil_saved${++serial}` };
        }
        case "follows.toggle":
          return { following: body.on === true };
        case "mail.message.get": {
          const m = mail.get(String(body.messageId));
          if (!m || mailGetFails) throw fail("validation.not_found", trace);
          return {
            message: {
              id: m.id,
              threadId: m.threadId,
              subject: m.subject,
              from: { address: m.from, ...(m.fromName ? { name: m.fromName } : {}) },
              to: m.to.map((address) => ({ address })),
              cc: (m.cc ?? []).map((address) => ({ address })),
            },
            attachments: m.attachments ?? [],
          };
        }
        case "mail.thread.get": {
          // mail reads a thread whole, whichever contact each message was filed under
          const ms = [...mail.values()]
            .filter((m) => m.threadId === body.threadId)
            .sort((a, b) => (a.at ?? NOW) - (b.at ?? NOW));
          if (!ms.length || mailGetFails) throw fail("validation.not_found", trace);
          const people = [...new Set(ms.flatMap((m) => [m.from, ...m.to, ...(m.cc ?? [])]))].map((address) => ({
            address,
          }));
          return {
            threadId: body.threadId,
            subject: (ms[0]?.subject ?? "").replace(/^(re|fwd?):\s*/i, ""),
            role: ms[0]?.role ?? "none",
            participants: people,
            messages: ms.map((m) => ({
              id: m.id,
              at: m.at ?? NOW,
              direction: "in",
              mailboxId: m.mailboxId ?? "mbx_work",
              mailboxIds: [m.mailboxId ?? "mbx_work"],
              from: { address: m.from, ...(m.fromName ? { name: m.fromName } : {}) },
              to: m.to.map((address) => ({ address })),
              cc: (m.cc ?? []).map((address) => ({ address })),
              subject: m.subject,
              body: m.body ?? "",
              reactions: [],
              attachments: [],
              isPrivate: false,
            })),
          };
        }
        case "mail.drafts.list": {
          const c = typeof body.contactId === "string" ? contacts.get(body.contactId) : undefined;
          return { drafts: c?.draft ? [{ id: "eml_draft1", status: "draft" }] : [] };
        }
        case "mail.mailbox.list":
          return { mailboxes };
        case "telephony.number.list":
          return { numbers };
        case "meetings.list": {
          if (meetingsFail) throw fail("internal.unavailable", trace);
          return { meetings };
        }
        case "access.principals.list":
          return {
            principals: people.map((id) => ({
              id,
              kind: "person",
              name: id,
              status: "active",
              roles: [],
              groups: [],
            })),
          };
        case "access.groups.list":
          return {
            groups: groups
              .filter((g) => g.name.toLowerCase().includes(String(body.q ?? "").toLowerCase()))
              .map((g) => ({ ...g, members: [], managers: [], builtIn: false })),
          };
        default:
          throw new Error(`unexpected capability ${cap}`);
      }
    },
    log: {
      info() {},
      warn(m, a) {
        if (process.env.INBOX_DEBUG) console.log(m, a);
      },
    },
  };
  ensure(ctx);

  return {
    ctx,
    emitted,
    called,
    contacts,
    mailboxOwners,
    mail,
    denied,
    meetings,
    groups,
    state,
    advance(ms: number) {
      clock += ms;
    },
    setMailboxes(m: Mailbox[]) {
      mailboxes = m;
    },
    setNumbers(n: NonNullable<HarnessOptions["numbers"]>) {
      numbers = n;
    },
    failTasks(on: boolean) {
      taskFails = on;
    },
    failMailGet(on: boolean) {
      mailGetFails = on;
    },
    failMeetings(on: boolean) {
      meetingsFail = on;
    },
    as(principal: InboxCtx["principal"]): InboxCtx {
      return Object.assign(Object.create(ctx) as InboxCtx, { principal });
    },
    /** their grants open the resource again */
    restoreTo(person: string, resource: { type: string; id: string }): void {
      hidden.get(person)?.delete(`${resource.type}:${resource.id}`);
    },
    /** this person's own grants no longer open the resource (they lost access to it) */
    hideFrom(person: string, resource: { type: string; id: string }): void {
      const set = hidden.get(person) ?? new Set<string>();
      set.add(`${resource.type}:${resource.id}`);
      hidden.set(person, set);
    },
    rows(sql: string, ...args: unknown[]) {
      return ctx.db.all(sql, ...args) as Record<string, string | number | null>[];
    },
    named(name: string): Emitted[] {
      return emitted.filter((e) => e.name === name);
    },
    calls(cap: string): Called[] {
      return called.filter((c) => c.cap === cap);
    },
  };
}

export type Harness = ReturnType<typeof harness>;

export const LEE: Contact = {
  id: "rec_lee01",
  type: "contact",
  name: "Pat Lee",
  emails: ["pat@acme.test"],
  phones: ["+14155550177"],
  domain: "acme.test",
  owner: "usr_maya01",
};
export const DANA: Contact = {
  id: "rec_dana1",
  type: "contact",
  name: "Dana Fox",
  emails: ["dana@fox.test"],
  phones: [],
  domain: "fox.test",
};

export interface Link {
  channel?: "email" | "sms" | "call";
  address: string;
  direction?: "in" | "out";
  at?: number;
  id?: string;
  mailboxId?: string;
  numberId?: string;
  preview?: string;
}
let seq = 0;
/** The input of one inbox.link_message call, with the reference kind that goes with the channel. */
export function link(o: Link) {
  const channel = o.channel ?? "email";
  const n = ++seq;
  const prefix = channel === "email" ? "eml" : channel === "sms" ? "sms" : "cal";
  return {
    channel,
    ref: { kind: channel === "email" ? ("mail_message" as const) : channel, id: o.id ?? `${prefix}_t${n}` },
    address: o.address,
    direction: o.direction ?? ("in" as const),
    at: o.at ?? NOW + n * 1000,
    ...(o.mailboxId ? { mailboxId: o.mailboxId } : {}),
    ...(o.numberId ? { numberId: o.numberId } : {}),
    ...(o.preview !== undefined ? { preview: o.preview } : {}),
  };
}

/** Errors of a value against the frozen contract of a capability (its input or output schema); empty means it conforms. */
export function contractErrors(cap: string, side: "in" | "out", value: unknown): string[] {
  const def = registry.capabilities.filter((c) => c.name === cap).sort((a, b) => b.v - a.v)[0];
  if (!def) return [`${cap} is not in the registry`];
  return validate(side === "in" ? def.input : def.output, value, "", registry.$defs);
}

/** The error code of a thrown HostError, or "" for anything else. */
export function codeOf(err: unknown): string {
  const shaped = err as { error?: { code?: string } } | null;
  return shaped?.error?.code ?? "";
}
