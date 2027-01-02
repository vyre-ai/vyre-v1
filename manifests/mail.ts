// mail (lane L5): mailboxes, Gmail/Graph/IMAP sync, the single send API (mail.send), drafts, inbound routes,
// sending domains with SPF/DKIM/DMARC checks (at Resend, at Mailgun, or over SMTP on any mail server), shared inboxes. Spec 2.18 (Sending, Message status), 2.19, 2.10 (mail sync).
// DECISION: events for email are `mail.received` plus the spec names message.sent/delivered/bounced/complained.
// Spec 2.18 calls the inbound event `message.received`, but the chat module already declares `message.received`
// (ARCHITECTURE 6.1), so email uses `mail.received` and SMS uses `sms.received` (telephony).
// DECISION: telephony.send_sms emits the same message.sent/message.bounced events with channel 'sms'.
// Message-level capabilities bind to the mail_message row. Its ACL is multi: one message can sit in several inboxes
// (inboxIds), any inbox that grants is enough, and the private flag removes it from the linked record.
// DECISION: snippets and templates for the composer belong to the templates and email-builder-api modules.
import {
  bindInputs,
  defineManifest,
  entity,
  ev,
  health,
  outward,
  read,
  screen,
  setting,
  t,
  write,
} from "../packages/contracts/src/index.ts";
import { email, id, pageIn, pageOut, threadMessage, threadParty, threadRole } from "./_common.ts";

const emlId = t.id("eml");
const cnvId = t.id("cnv");
const rteId = t.id("rte");
const recipient = t.obj({ address: email, name: t.opt(t.str()), contactId: t.opt(id.record) });
const mailboxKind = t.enm("personal", "shared", "agent", "service");
const provider = t.enm("google", "microsoft", "imap", "inbound_only");
const privacy = t.enm("private", "space", "people");
const mboxState = t.enm("pending", "syncing", "paused", "error", "disconnected");
const msgStatus = t.enm("draft", "queued", "sent", "delivered", "bounced", "complained", "failed", "received");
const dnsState = t.enm("pass", "fail", "pending");
const sendProvider = t.enm("resend", "mailgun", "smtp");
const setupStep = t.enm("choose_provider", "connect_server", "add_domain", "publish_dns", "set_default", "ready");
const smtpSecurity = t.enm("starttls", "tls");
const smtpServer = {
  host: t.opt(t.str({ examples: ["smtp.example.com"] })),
  port: t.opt(t.int({ minimum: 1, maximum: 65535 })),
  security: t.opt(smtpSecurity),
  username: t.opt(t.str({ description: "On reads only the first two letters and the domain are returned" })),
};
const smtpState = {
  configured: t.bool(),
  ...smtpServer,
  state: t.enm("none", "unchecked", "ok", "failed"),
  detail: t.opt(t.str({ description: "Why the last test failed, in a sentence a person can act on" })),
  checkedAt: t.opt(t.ts()),
};

const tplField = t.obj({ key: t.str(), fallback: t.opt(t.str()) });
const tplOut = t.obj({
  key: t.str(),
  title: t.str(),
  subject: t.str(),
  text: t.str(),
  html: t.opt(t.str()),
  source: t.enm("document", "space", "builtin"),
  recordType: t.opt(id.recordType),
  version: t.int({ minimum: 1 }),
  updatedAt: t.opt(t.ts()),
  fields: t.arr(tplField),
});
const tplKey = t.str({
  pattern: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*){0,3}$",
  maxLength: 60,
  examples: ["signature.request"],
});

const mailboxRow = t.obj({
  id: id.mailbox,
  kind: mailboxKind,
  address: email,
  title: t.str(),
  ownerId: t.opt(id.user),
  agentId: t.opt(id.agent),
  provider,
  privacy,
  state: mboxState,
  lastSyncAt: t.opt(t.ts()),
});
const messageRow = t.obj({
  id: emlId,
  mailboxId: id.mailbox,
  inboxIds: t.arr(id.mailbox),
  threadId: t.str(),
  direction: t.enm("in", "out"),
  status: msgStatus,
  from: recipient,
  to: t.arr(recipient),
  cc: t.arr(recipient),
  subject: t.str(),
  snippet: t.str(),
  sentAt: t.ts(),
  contactId: t.opt(id.record),
  isPrivate: t.bool(),
  draftedByAgent: t.opt(id.agent),
  earlier: t.opt(
    t.obj(
      { at: t.ts(), text: t.str(), subject: t.str() },
      {
        description:
          "An agent draft that replaced an earlier one from the same agent on the same thread: when the earlier was written and what it said",
      },
    ),
  ),
});
const messageDetail = t.obj({
  message: messageRow,
  /** hidden copies, only on a message of ours that has not left yet: whoever can send it reads who gets it */
  bcc: t.opt(t.arr(recipient)),
  text: t.opt(t.str()),
  html: t.opt(t.str()),
  /** on a mail of ours that has not left yet: hand it back with Send */
  stamp: t.opt(t.str()),
  attachments: t.arr(
    t.obj({ attachmentId: t.str(), name: t.str(), mime: t.str(), size: t.int(), fileId: t.opt(id.file) }),
  ),
  provider: t.obj({
    providerId: t.opt(t.str()),
    dns: t.opt(t.obj({ spf: dnsState, dkim: dnsState, dmarc: dnsState })),
    traceId: id.trace,
  }),
});
const dnsRecord = t.obj({
  purpose: t.enm("spf", "dkim", "dmarc", "mx", "verify"),
  type: t.enm("TXT", "CNAME", "MX"),
  name: t.str(),
  value: t.str(),
  state: dnsState,
});
const domainRow = t.obj({
  id: id.domain,
  name: t.str({ examples: ["mail.example.com"] }),
  provider: sendProvider,
  spf: dnsState,
  dkim: dnsState,
  dmarc: dnsState,
  verified: t.bool(),
  isDefault: t.bool(),
  checkedAt: t.opt(t.ts()),
});
const routeRow = t.obj({
  id: rteId,
  domainId: id.domain,
  localPart: t.str({ examples: ["hello"] }),
  mailboxId: id.mailbox,
  provider: sendProvider,
});
const addressRow = t.obj({
  address: email,
  domainId: id.domain,
  kind: t.enm("mailbox", "alias"),
  mailboxId: id.mailbox,
  mailboxTitle: t.str(),
  routeId: t.opt(rteId),
  receives: t.bool({
    description: "false on a domain at your own mail server: the address can send, mail to it arrives there",
  }),
});
const composed = {
  to: t.arr(recipient, { minItems: 1 }),
  cc: t.opt(t.arr(recipient)),
  bcc: t.opt(t.arr(recipient)),
  subject: t.str(),
  text: t.opt(t.str()),
  html: t.opt(t.str()),
  attachments: t.opt(t.arr(id.file)),
  replyToMessageId: t.opt(emlId),
  contactId: t.opt(id.record),
  draftId: t.opt(emlId),
};
const stamp = t.opt(t.str()); // the mark of a draft as it was read (mail.message.get): refused if it changed since
const healthOut = { state: t.enm("healthy", "degraded", "down"), detail: t.opt(t.str()), latencyMs: t.opt(t.int()) };

const manifest = defineManifest({
  id: "mail",
  title: "Mail",
  owner: "L5",
  entities: [
    entity(
      "mailbox",
      "mail_mailbox",
      "mbx_",
      {
        kind: "choice",
        address: "email",
        title: "text",
        ownerId: "person",
        agentId: "text",
        provider: "choice",
        privacy: "choice",
        state: "status",
        connectionId: "text",
        lastSyncAt: "datetime",
        paused: "checkbox",
      },
      "mailbox",
      { ownerField: "ownerId", sync: { protectedFields: ["privacy", "state"] } },
    ),
    entity(
      "mail_message",
      "mail_message",
      "eml_",
      {
        mailboxId: "text",
        inboxIds: "text",
        providerId: "text",
        rfcMessageId: "text",
        threadId: "text",
        direction: "choice",
        status: "status",
        fromAddress: "email",
        toAddresses: "text",
        ccAddresses: "text",
        subject: "text",
        snippet: "text",
        body: { type: "longtext", label: "confidential" },
        sentAt: "datetime",
        contactId: "text",
        isPrivate: "checkbox",
        attachments: "files",
        draftedByAgent: "text",
        traceId: "text",
      },
      "mailbox",
      {
        parent: { entity: "mailbox", field: "mailboxId" },
        parentField: "inboxIds",
        multi: true,
        fts: ["subject", "snippet", "body"],
        sync: {
          profile: { desktop: "window", phone: "window", web: "window" },
          window: { days: 90, recentCount: 500 },
          maxLabel: "confidential",
          protectedFields: ["isPrivate"],
        },
      },
    ),
    entity(
      "sending_domain",
      "mail_domain",
      "dom_",
      {
        name: "text",
        provider: "choice",
        spf: "choice",
        dkim: "choice",
        dmarc: "choice",
        verified: "checkbox",
        isDefault: "checkbox",
        records: "longtext",
        checkedAt: "datetime",
      },
      "domain",
      { sync: { profile: { desktop: "none", phone: "none", web: "none" } } },
    ),
    entity(
      "inbound_route",
      "mail_route",
      "rte_",
      { domainId: "text", localPart: "text", mailboxId: "text", provider: "choice" },
      "domain",
      {
        parentField: "domainId",
        sync: { profile: { desktop: "none", phone: "none", web: "none" } },
      },
    ),
  ],
  events: [
    // ---- erase and purge (P-CC_39): governance removes data through these; each hard-deletes inside its own store
    ev("mail.message_erased", "A mail message was erased for good: body, attachments and search entries (ids only)", {
      p: { messageId: t.id("eml") },
      subject: ["entity", "/messageId"],
      retention: "audit",
    }),
    ev("mail.received", "An email arrived in a mailbox (deduped across inboxes)", {
      p: {
        messageId: emlId,
        mailboxId: id.mailbox,
        from: email,
        subject: t.str(),
        contactId: t.opt(id.record),
        auto: t.opt(t.bool()),
        threadId: t.opt(t.str()),
      },
      subject: ["mailbox", "/mailboxId"],
      label: "subject",
      redact: ["/subject"],
      trigger: { title: "An email arrives", fields: ["/mailboxId", "/from", "/auto"] },
    }),
    ev("message.sent", "A message left the Space (email or text)", {
      p: {
        messageId: t.str(),
        channel: t.enm("email", "sms"),
        mailboxId: t.opt(id.mailbox),
        contactId: t.opt(id.record),
      },
      subject: ["entity", "/messageId"],
      label: "subject",
      replay: "stub",
    }),
    ev("message.delivered", "The provider reports delivery", {
      p: { messageId: t.str(), channel: t.enm("email", "sms") },
      subject: ["entity", "/messageId"],
      replay: "stub",
    }),
    ev("message.bounced", "A message bounced or could not be delivered", {
      p: {
        messageId: t.str(),
        channel: t.enm("email", "sms"),
        address: t.str(),
        kind: t.enm("hard", "soft"),
        reason: t.opt(t.str()),
      },
      subject: ["entity", "/messageId"],
      replay: "stub",
      trigger: { title: "A message bounces", fields: ["/channel", "/kind"] },
    }),
    ev("message.complained", "The recipient marked a message as spam", {
      p: { messageId: t.str(), channel: t.enm("email", "sms"), address: t.str() },
      subject: ["entity", "/messageId"],
      replay: "stub",
    }),
    ev("message.opened", "A recipient opened an email", {
      p: { messageId: t.str() },
      subject: ["entity", "/messageId"],
      replay: "stub",
    }),
    ev("message.clicked", "A recipient clicked a link in an email", {
      p: { messageId: t.str(), url: t.opt(t.str()) },
      subject: ["entity", "/messageId"],
      replay: "stub",
    }),
    ev("message.failed", "A send failed before reaching the provider", {
      p: { messageId: t.str(), channel: t.enm("email", "sms"), reason: t.str() },
      subject: ["entity", "/messageId"],
      replay: "stub",
    }),
    ev("message.send_cancelled", "A person undid a send that was still waiting", {
      p: { messageId: emlId, mailboxId: id.mailbox, by: t.str() },
      subject: ["entity", "/messageId"],
    }),
    ev("message.suppressed", "A send was refused for a suppressed address or missing consent", {
      p: { channel: t.enm("email", "sms"), address: t.str(), reason: t.str() },
      subject: ["entity", "/address"],
    }),
    ev("mail_draft.saved", "A draft was created or changed (an agent draft carries a Gate line)", {
      p: { draftId: emlId, mailboxId: id.mailbox, byAgent: t.opt(id.agent), contactId: t.opt(id.record) },
      subject: ["entity", "/draftId"],
      label: "subject",
    }),
    ev("mail_draft.discarded", "A draft was discarded", { p: { draftId: emlId }, subject: ["entity", "/draftId"] }),
    ev("mailbox.created", "A shared, agent or service mailbox was created", {
      p: { mailboxId: id.mailbox, kind: mailboxKind, address: email, private: t.opt(t.bool()) },
      subject: ["mailbox", "/mailboxId"],
    }),
    ev("mailbox.connected", "A mailbox connection was created (Pending until the first sync); one notice per member", {
      p: { mailboxId: id.mailbox, memberId: t.opt(id.user), provider, auto: t.bool(), private: t.opt(t.bool()) },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
    }),
    ev("mailbox.paused", "The owner paused a mailbox; filing stops", {
      p: { mailboxId: id.mailbox },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
    }),
    ev("mailbox.resumed", "The owner resumed a mailbox", {
      p: { mailboxId: id.mailbox },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
    }),
    ev(
      "mailbox.privacy_changed",
      "A mailbox moved between private, shared with the Space and shared with chosen people",
      {
        p: { mailboxId: id.mailbox, privacy },
        subject: ["mailbox", "/mailboxId"],
        vis: "participants",
      },
    ),
    ev("mailbox.disconnected", "A mailbox connection was removed", {
      p: { mailboxId: id.mailbox },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
    }),
    ev("mailbox.sync_completed", "A mailbox sync finished", {
      p: { mailboxId: id.mailbox, received: t.int(), sent: t.int() },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
    }),
    ev("mailbox.sync_failed", "A mailbox sync failed; the owner sees the next step", {
      p: { mailboxId: id.mailbox, reason: t.str() },
      subject: ["mailbox", "/mailboxId"],
      vis: "participants",
      notify: "sync.attention",
    }),
    ev("sending_domain.added", "A sending domain was added", {
      p: { domainId: id.domain, name: t.str(), provider: sendProvider },
      subject: ["domain", "/domainId"],
    }),
    ev("sending_domain.checked", "SPF, DKIM and DMARC were checked", {
      p: { domainId: id.domain, spf: dnsState, dkim: dnsState, dmarc: dnsState },
      subject: ["domain", "/domainId"],
    }),
    ev("sending_domain.removed", "A sending domain was removed", {
      p: { domainId: id.domain, name: t.str() },
      subject: ["domain", "/domainId"],
    }),
    ev("inbound_route.saved", "An inbound route was set", {
      p: { routeId: rteId, domainId: id.domain, localPart: t.str(), mailboxId: id.mailbox },
      subject: ["domain", "/domainId"],
    }),
    ev("inbound_route.removed", "An inbound route was removed", {
      p: { routeId: rteId, domainId: id.domain },
      subject: ["domain", "/domainId"],
    }),
  ],
  capabilities: [
    // ---- erase and purge (P-CC_39)
    write("mail.message.erase", "Erase one mail message for good (governance erase)", {
      level: "manage",
      perm: "policy.manage",
      idem: "key",
      in: { messageId: t.id("eml") },
      out: { erased: t.bool() },
      emits: ["mail.message_erased"],
      audit: "always",
      risk: "high",
      errors: ["permission.on_hold"],
    }),
    // ---- one matter, one agent
    read("mail.matter", "System: who an email would really go to, and under which subjects, so its matter can be taken. Only the server may call it", {
      in: { send: t.json() },
      out: { to: t.arr(t.str()), subjects: t.arr(t.str()), sendAt: t.opt(t.ts()) },
      perm: null,
      level: "view",
    }),
    // ---- mailboxes
    read(
      "mail.mailbox.list",
      "List mailboxes the caller can see (own, shared with the Space, agent and service mailboxes)",
      {
        in: { scope: t.opt(t.enm("mine", "shared", "all")), kind: t.opt(mailboxKind), ...pageIn },
        out: { mailboxes: t.arr(mailboxRow), ...pageOut },
        tool: "inbox",
        label: "filter",
      },
    ),
    read("mail.mailbox.get", "Read one mailbox with its sync state", {
      in: { mailboxId: id.mailbox },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      tool: "inbox",
      label: "check",
    }),
    write("mail.mailbox.create", "Create a shared, agent or service mailbox (hello@, support@, an agent address)", {
      in: {
        kind: t.enm("shared", "agent", "service"),
        address: email,
        title: t.str(),
        agentId: t.opt(id.agent),
        provider: t.opt(provider),
        privacy: t.opt(privacy),
      },
      out: { mailbox: mailboxRow },
      perm: "connectors.manage",
      gate: { act: "send", when: "actor.kind != 'person'" },
      emits: ["mailbox.created"],
      idem: "key",
      tool: "inbox",
      errors: ["validation.duplicate"],
    }),
    write("mail.mailbox.update", "Rename a mailbox or change its agent", {
      in: { mailboxId: id.mailbox, title: t.opt(t.str()), agentId: t.opt(id.agent) },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      level: "manage",
      gate: { act: "send", when: "actor.kind != 'person'" },
      tool: "inbox",
    }),
    write("mail.mailbox.set_privacy", "Mark a mailbox private, shared with the Space or shared with chosen people", {
      in: { mailboxId: id.mailbox, privacy },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      level: "manage",
      gate: { act: "send", when: "actor.kind != 'person'" },
      emits: ["mailbox.privacy_changed"],
      audit: "always",
      tool: "inbox",
    }),
    write("mail.mailbox.pause", "Pause a mailbox connection; filing and sync stop", {
      in: { mailboxId: id.mailbox },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      level: "manage",
      gate: { act: "send", when: "mail.non_sync_actor(input)" },
      emits: ["mailbox.paused"],
      audit: "always",
      tool: "inbox",
    }),
    write("mail.mailbox.resume", "Resume a paused mailbox connection", {
      in: { mailboxId: id.mailbox },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      level: "manage",
      gate: { act: "send", when: "mail.non_sync_actor(input)" },
      emits: ["mailbox.resumed"],
      audit: "always",
      tool: "inbox",
    }),
    write("mail.mailbox.set_sync_state", "A connection reports its sign-in lost (error) or working again (syncing)", {
      in: { mailboxId: id.mailbox, state: t.enm("error", "syncing"), reason: t.opt(t.str()) },
      out: { mailbox: mailboxRow },
      on: ["mailbox", "/mailboxId"],
      level: "use",
      gate: { act: "send", when: "mail.non_sync_actor(input)" },
      emits: ["mailbox.sync_failed"],
      tool: "inbox",
      idem: "natural",
    }),
    write("mail.mailbox.disconnect", "Remove a mailbox connection (mail already filed to records stays)", {
      in: { mailboxId: id.mailbox },
      out: { disconnected: t.bool() },
      on: ["mailbox", "/mailboxId"],
      level: "manage",
      emits: ["mailbox.disconnected"],
      audit: "always",
      tool: "inbox",
      gate: { act: "delete", when: "actor.kind != 'person'" },
    }),
    write("mail.connect", "Connect the caller's own Gmail, Outlook or IMAP mailbox", {
      in: {
        provider: t.enm("google", "microsoft", "imap"),
        address: email,
        privacy: t.opt(privacy),
        imap: t.opt(
          t.obj({ host: t.str(), port: t.int(), secure: t.bool(), username: t.str(), passwordHandle: id.handle }),
        ),
        connectionId: t.opt(
          t.str({
            pattern: "^(gua|mua)_[0-9a-f]{32}$",
            examples: ["gua_0123456789abcdef0123456789abcdef"],
            description:
              "A person's own Gmail or Outlook sign-in (google.user.*, ms.user.*) the mailbox reads and sends through",
          }),
        ),
      },
      out: { mailbox: mailboxRow },
      gate: { act: "send", when: "actor.kind != 'person'" },
      emits: ["mailbox.connected"],
      idem: "key",
      tool: "inbox",
      offline: "online",
      errors: ["provider.auth_failed", "validation.duplicate"],
    }),
    write(
      "mail.member_pause",
      "The connector stops a member's delegated mailbox, or starts it again; what is already in Vyre stays theirs",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        in: { provider: t.enm("google", "microsoft"), address: email, paused: t.bool() },
        out: { changed: t.int() },
        perm: "connectors.manage",
        emits: ["mailbox.paused", "mailbox.resumed"],
        audit: "always",
      },
    ),
    write(
      "mail.auto_connect_members",
      "Create Pending mail connections for every mapped member when delegation is set and auto-connect is on (one notice each)",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        in: { provider: t.enm("google", "microsoft"), members: t.arr(t.obj({ userId: id.user, email })) },
        out: { created: t.int(), notified: t.int(), skipped: t.int() },
        perm: "connectors.manage",
        emits: ["mailbox.connected"],
        idem: "key",
        audit: "always",
      },
    ),
    write("mail.sync_now", "Sync a mailbox now", {
      in: { mailboxId: id.mailbox },
      out: { runId: id.run },
      on: ["mailbox", "/mailboxId"],
      level: "use",
      emits: ["mailbox.sync_completed", "mailbox.sync_failed"],
      run: { kind: "mail_sync", stoppable: true },
      tool: "inbox",
      idem: "natural",
    }),
    read("mail.health", "Mail sync health: age of the last successful sync per mailbox (worst state wins)", {
      in: { mailboxId: t.opt(id.mailbox) },
      out: healthOut,
    }),
    // ---- messages
    read("mail.message.get", "Read one message with attachments, provider id, DNS check state and trace id", {
      in: { messageId: emlId },
      out: messageDetail,
      tool: "inbox",
      label: "check",
    }),
    read("mail.thread.get", "Read one email thread whole, oldest first, with your role in it", {
      in: { threadId: t.str({ examples: ["18c2a1f04e9b"] }), images: t.opt(t.bool()) },
      out: {
        threadId: t.str(),
        subject: t.str(),
        role: threadRole,
        participants: t.arr(threadParty),
        messages: t.arr(threadMessage),
      },
      tool: "inbox",
      label: "check",
      errors: ["validation.bad_input"],
    }),
    read("mail.message.list", "List messages of a mailbox, thread or contact", {
      in: {
        mailboxId: t.opt(id.mailbox),
        threadId: t.opt(t.str()),
        contactId: t.opt(id.record),
        status: t.opt(msgStatus),
        ...pageIn,
      },
      out: { messages: t.arr(messageRow), ...pageOut, note: t.opt(t.str()) },
      tool: "inbox",
      label: "filter",
    }),
    read("mail.message.search", "Search mail, newest first", {
      in: {
        q: t.opt(t.str()),
        sender: t.opt(t.str({ description: "Name or email" })),
        mailboxId: t.opt(id.mailbox),
        from: t.opt(t.ts()),
        to: t.opt(t.ts()),
        ...pageIn,
      },
      out: { messages: t.arr(messageRow), ...pageOut, note: t.opt(t.str()) },
      tool: "inbox",
      label: "filter",
    }),
    write(
      "mail.message.set_private",
      "Mark a message private so it stays out of the record, or clear the mark (inbox owner only)",
      {
        in: { messageId: emlId, isPrivate: t.bool() },
        out: { message: messageRow },
        tool: "inbox",
        audit: "always",
        offline: "patch",
      },
    ),
    write("mail.attachment.save", "Save an attachment into Files", {
      gate: { act: "authority", scope: "access", when: "files.save_widens(input)" },
      in: { messageId: emlId, attachmentId: t.str(), folderId: t.opt(id.folder) },
      out: { fileId: id.file },
      tool: "inbox",
      idem: "key",
    }),
    // ---- the single send API
    read("mail.send_preview", "Dry run of a send: who would be reached and who is suppressed, without sending", {
      in: {
        mailboxId: id.mailbox,
        senderId: t.opt(
          t.str({
            description:
              "From comms.senders.list; the mailbox id",
            examples: ["mbx_a1b2c3"],
          }),
        ),
        channel: t.opt(t.enm("email")),
        to: t.arr(recipient, { minItems: 1 }),
      },
      out: {
        allowed: t.arr(email),
        suppressed: t.arr(t.obj({ address: email, reason: t.str() })),
        providerRoute: t.enm("mailbox", "space_domain"),
      },
      on: ["mailbox", "/mailboxId"],
      level: "use",
      tool: "inbox",
    }),
    outward("mail.send", "Send an email (limits, Gate apply)", {
      in: {
        mailboxId: id.mailbox,
        senderId: t.opt(
          t.str({
            description:
              "A sender from comms.senders.list (for email, the mailbox id)",
            examples: ["mbx_a1b2c3"],
          }),
        ),
        route: t.opt(t.enm("mailbox", "space_domain")),
        ...composed,
        stamp,
        // a template names the subject and the body: send `templateKey` (with the document and record it is about, and any values) in place of subject and text
        subject: t.opt(t.str()),
        templateKey: t.opt(tplKey),
        documentId: t.opt(id.file),
        recordId: t.opt(id.record),
        vars: t.opt(t.rec()),
        sendAt: t.opt(t.ts()),
        holdFor: t.opt(
          t.int({
            minimum: 0,
            maximum: 30,
            description:
              "Seconds held for undo",
          }),
        ),
        unsubscribe: t.opt(t.bool()), // carry an unsubscribe link and the List-Unsubscribe headers: every Automations email does
      },
      out: {
        messageId: t.opt(emlId),
        status: t.enm("queued", "sent", "held", "suppressed"),
        holdUntil: t.opt(t.ts({ description: "When it leaves" })),
        taskId: t.opt(id.task),
        suppressed: t.arr(email),
        note: t.opt(
          t.str({
            description: "Set when the Space sending window or speed limit held the message: why, and when it leaves",
          }),
        ),
      },
      on: ["mailbox", "/mailboxId"],
      level: "use",
      gate: "send",
      emits: ["message.sent", "message.suppressed", "message.failed", "mail_draft.saved", "message.bounced"],
      tool: "inbox",
      offline: "queue",
      cli: "vyre mail send",
      errors: [
        "permission.needs_approval",
        "validation.precondition_failed",
        "provider.auth_failed",
        "provider.rate_limited",
        "permission.above_clearance",
      ],
      ex: {
        input: {
          idempotencyKey: "idem_1",
          mailboxId: "mbx_a1b2c3",
          to: [{ address: "maya@example.com" }],
          subject: "Hello",
          text: "Hi Maya",
        },
        output: { messageId: "eml_a1b2c3", status: "queued", suppressed: [] },
      },
    }),
    write(
      "mail.send_cancel",
      "Undo a send that is still waiting",
      {
        in: { messageId: emlId },
        out: { messageId: emlId, status: t.enm("cancelled") },
        emits: ["message.send_cancelled", "mail_draft.saved"],
        // use, like mail.send: whoever could send it can reach the check that it was theirs (or that they manage the mailbox); the handler decides the rest
        level: "use",
        errors: ["validation.not_found", "permission.no_grant", "validation.precondition_failed"],
        idem: "natural",
        audit: "always",
        offline: "online",
      },
    ),
    // DECISION: shared-inbox sends need comms.shared_send and agent sends need comms.agent_send; the handler checks the key
    // that matches the sender because a capability carries one permission field.
    outward(
      "mail.send_as",
      "Send through a member's own Gmail, Graph or IMAP mailbox (replies go out from the inbox the thread came in on)",
      {
        in: {
          mailboxId: id.mailbox,
          senderId: t.opt(
            t.str({
              description:
                "A sender from comms.senders.list (for email, the mailbox id)",
              examples: ["mbx_a1b2c3"],
            }),
          ),
          ...composed,
        },
        out: { messageId: emlId, providerId: t.opt(t.str()) },
        on: ["mailbox", "/mailboxId"],
        level: "use",
        gate: "send",
        emits: ["message.sent", "message.failed"],
        errors: ["provider.auth_failed", "provider.rate_limited"],
      },
    ),
    write("mail.draft", "Write or change a draft (agent's wait)", {
      in: { mailboxId: id.mailbox, ...composed, to: t.opt(t.arr(recipient)), subject: t.opt(t.str()), stamp },
      out: {
        draftId: emlId,
        stamp: t.opt(t.str()),
        gateLine: t.opt(t.str({ description: "Why a send of this draft will be held for approval" })),
      },
      on: ["mailbox", "/mailboxId"],
      level: "use",
      emits: ["mail_draft.saved"],
      idem: "key",
      tool: "inbox",
      offline: "queue",
    }),
    read("mail.drafts.list", "List drafts for a mailbox or contact", {
      in: {
        mailboxId: t.opt(id.mailbox),
        contactId: t.opt(id.record),
        address: t.opt(
          t.str({
            description:
              "Only drafts written to this address (To or Cc): a conversation with someone who is not a contact yet",
            examples: ["maya@example.com"],
          }),
        ),
        ...pageIn,
      },
      out: { drafts: t.arr(messageRow), ...pageOut },
      tool: "inbox",
      label: "filter",
    }),
    write("mail.drafts.discard", "Discard a draft", {
      in: { draftId: emlId },
      out: { discarded: t.bool() },
      emits: ["mail_draft.discarded"],
      tool: "inbox",
      offline: "queue",
    }),
    // ---- inbound and status (system)
    write(
      "mail.ingest",
      "Land one inbound or synced message: dedupe on provider id, one record across inboxes, link to a contact (sure matches link, unsure go to Needs you)",
      {
        in: {
          source: t.enm("google", "microsoft", "imap", "resend", "mailgun"),
          mailboxId: t.opt(id.mailbox),
          envelopeTo: t.opt(email),
          providerId: t.str(),
          rfcMessageId: t.str(),
          threadKey: t.opt(t.str()),
          direction: t.opt(t.enm("in", "out")),
          from: recipient,
          to: t.arr(recipient),
          cc: t.opt(t.arr(recipient)),
          subject: t.str(),
          text: t.opt(t.str()),
          html: t.opt(t.str()),
          receivedAt: t.ts(),
          attachments: t.opt(t.arr(t.obj({ name: t.str(), mime: t.str(), size: t.int(), blobId: id.blob }))),
          headers: t.opt(t.rec(t.str())),
        },
        out: {
          messageId: emlId,
          deduped: t.bool(),
          linked: t.enm("sure", "unsure", "none"),
          contactId: t.opt(id.record),
          conversationId: t.opt(cnvId),
          taskId: t.opt(id.task),
        },
        emits: ["mail.received"],
        idem: "natural",
        offline: "online",
      },
    ),
    write(
      "mail.status_update",
      "Apply a provider status (delivered, bounced, complained, opened, clicked, failed); hard bounces and complaints write the suppression list",
      {
        in: {
          providerId: t.str(),
          status: t.enm("delivered", "bounced", "complained", "opened", "clicked", "failed"),
          kind: t.opt(t.enm("hard", "soft")),
          reason: t.opt(t.str()),
          address: t.opt(t.str()),
          url: t.opt(t.str()),
          at: t.ts(),
        },
        out: { messageId: t.opt(emlId), suppressed: t.bool() },
        emits: [
          "message.delivered",
          "message.bounced",
          "message.complained",
          "message.opened",
          "message.clicked",
          "message.failed",
        ],
        idem: "natural",
      },
    ),
    // ---- delivery trail and soft-bounce retries (lane r42-email-in)
    read("mail.delivery.trail", "Delivery trail of a sent message: events, retries, blocked addresses", {
      in: { messageId: emlId },
      out: {
        messageId: emlId,
        state: t.enm("waiting", "sent", "delivered", "retrying", "held", "bounced", "complained", "failed"),
        sentBy: t.opt(t.obj({ kind: t.str(), id: t.str() })),
        events: t.arr(
          t.obj({
            kind: t.enm(
              "queued",
              "held",
              "sent",
              "delivered",
              "opened",
              "clicked",
              "soft_bounced",
              "bounced",
              "complained",
              "failed",
              "retry_scheduled",
              "retried",
              "gave_up",
              "cancelled",
            ),
            at: t.ts(),
            label: t.str(),
            address: t.opt(t.str()),
            detail: t.opt(t.str()),
          }),
        ),
        blocked: t.arr(t.obj({ address: t.str(), reason: t.str() })),
        retry: t.opt(
          t.obj({ address: t.str(), attempt: t.int({ minimum: 0 }), of: t.int({ minimum: 1 }), nextAt: t.opt(t.ts()) }),
        ),
      },
      label: "check",
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    write("mail.delivery.retry", "Vyre-only: resend a soft-bounced message to that address", {
      in: { messageId: emlId, address: t.str(), attempt: t.int({ minimum: 1, maximum: 3 }) },
      out: { outcome: t.enm("sent", "skipped", "gave_up", "rescheduled", "held"), messageId: t.opt(emlId) },
      // the retry resends a message that already passed the Gate once; carrying the same act makes the provider call inside it count as cleared, never asked a second time
      gate: "send",
      emits: ["message.sent", "message.suppressed", "message.failed", "message.bounced", "message.delivered"],
      idem: "natural",
    }),
    // ---- named email templates (lane r42-email-in)
    read("mail.template.list", "List email templates", {
      out: {
        templates: t.arr(
          t.obj({
            key: t.str(),
            title: t.str(),
            subject: t.str(),
            source: t.enm("space", "builtin"),
            customised: t.bool(),
            updatedAt: t.opt(t.ts()),
          }),
        ),
      },
    }),
    read("mail.template.get", "Read an email template (a document's own wording with documentId)", {
      in: { key: tplKey, documentId: t.opt(id.file) },
      out: { template: tplOut },
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    write("mail.template.save", "Save the Space's email template; text may hold {{field}} or {{field|fallback}}", {
      in: {
        key: tplKey,
        title: t.opt(t.str()),
        subject: t.str(),
        text: t.str(),
        html: t.opt(t.str()),
        recordType: t.opt(id.recordType),
      },
      out: { template: tplOut },
      gate: { act: "send", when: "actor.kind != 'person'" },
      perm: "comms.templates",
      idem: "natural",
      errors: ["validation.bad_input"],
    }),
    write("mail.template.reset", "Reset a template to the one that ships with Vyre", {
      in: { key: tplKey },
      out: { reset: t.bool() },
      gate: { act: "send", when: "actor.kind != 'person'" },
      perm: "comms.templates",
      idem: "natural",
    }),
    read("mail.template.preview", "Preview a template or draft filled from a record and values; names blank fields", {
      in: {
        key: t.opt(tplKey),
        documentId: t.opt(id.file),
        subject: t.opt(t.str()),
        text: t.opt(t.str()),
        html: t.opt(t.str()),
        recordId: t.opt(id.record),
        vars: t.opt(t.rec()),
      },
      out: {
        subject: t.str(),
        text: t.str(),
        html: t.opt(t.str()),
        source: t.enm("document", "space", "builtin", "draft"),
        blanks: t.arr(t.str()),
        fallbacks: t.arr(t.str()),
      },
      label: "check",
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    read("mail.template.for_document.get", "The template a document uses, and whether it has its own", {
      in: { documentId: id.file, key: tplKey },
      out: { override: t.bool(), template: tplOut },
      on: ["file", "/documentId"],
      // (no MCP tool: mail.template.get with documentId reads it, and a person clears it in the document)
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    write("mail.template.for_document.set", "Give a document its own email template wording", {
      in: { documentId: id.file, key: tplKey, subject: t.str(), text: t.str(), html: t.opt(t.str()) },
      out: { template: tplOut },
      on: ["file", "/documentId"],
      level: "edit",
      gate: { act: "send", when: "actor.kind != 'person'" },
      perm: "comms.templates",
      idem: "natural",
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    write("mail.template.for_document.clear", "Return a document to the Space's template", {
      in: { documentId: id.file, key: tplKey },
      out: { cleared: t.bool() },
      on: ["file", "/documentId"],
      level: "edit",
      gate: { act: "send", when: "actor.kind != 'person'" },
      perm: "comms.templates",
      // (no MCP tool: mail.template.get with documentId reads it, and a person clears it in the document)
      idem: "natural",
    }),
    // ---- watching inboxes (lane r42-email-in)
    read("mail.inbox.monitor", "Inbox health: how fed, last received, what failed and the fix; unrouted addresses", {
      in: { mailboxId: t.opt(id.mailbox) },
      out: {
        inboxes: t.arr(
          t.obj({
            mailboxId: id.mailbox,
            address: email,
            kind: mailboxKind,
            how: t.enm("imap", "google", "microsoft", "provider_webhook"),
            state: t.enm("ok", "late", "failing", "paused"),
            lastReceivedAt: t.opt(t.ts()),
            lastSyncAt: t.opt(t.ts()),
            receivedToday: t.int({ minimum: 0 }),
            problem: t.opt(t.obj({ reason: t.str(), fix: t.str(), at: t.ts() })),
          }),
        ),
        unrouted: t.arr(t.obj({ address: t.str(), reason: t.str(), fix: t.str(), at: t.ts() })),
      },
      label: "check",
      errors: ["validation.bad_input", "validation.not_found"],
    }),
    // the tool for a sent message's delivery: its trail (mail.delivery.trail). The retry behind it is the host's own follow-up and is not reachable by a person or an agent
    read(
      "mail.delivery_state",
      "A sent message's delivery trail (messageId), else the sent messages that bounced or are being retried",
      {
        in: { messageId: t.opt(emlId) },
        out: { result: t.json() },
        tool: "inbox",
        errors: ["validation.bad_input", "validation.not_found"],
      },
    ),
    write(
      "mail.unsubscribe",
      "Inbound: a person pressed the unsubscribe link in an email; writes the Suppression list",
      {
        in: { token: t.str() },
        out: { ok: t.bool() },
        http: { method: "POST", path: "/hooks/unsubscribe" },
      },
    ),
    // ---- sending domains and inbound routes
    read("mail.domain.list", "List sending domains with SPF, DKIM and DMARC state", {
      in: { ...pageIn },
      out: { domains: t.arr(domainRow), ...pageOut },
      tool: "inbox",
    }),
    read("mail.domain.get", "Read one sending domain with the DNS records to publish", {
      in: { domainId: id.domain },
      out: { domain: domainRow, records: t.arr(dnsRecord) },
      on: ["domain", "/domainId"],
      tool: "inbox",
    }),
    read("mail.setup.status", "The Space's email setup in one read: how it sends, what is missing and the next step", {
      in: {},
      out: {
        provider: sendProvider,
        smtp: t.obj(smtpState),
        domains: t.arr(domainRow),
        rechecks: t.arr(
          t.obj({
            domainId: id.domain,
            failures: t.int({ minimum: 1 }),
            why: t.opt(t.str()),
            checkedAt: t.opt(t.ts()),
          }),
        ),
        cleanups: t.arr(
          t.obj({
            id: t.str(),
            kind: t.enm("provider_route", "duplicate_route"),
            note: t.str(),
            attempts: t.int({ minimum: 0 }),
            lastError: t.opt(t.str()),
            createdAt: t.ts(),
          }),
        ),
        done: t.arr(setupStep),
        step: setupStep,
        next: t.str({ description: "The next thing to do, one sentence" }),
        ready: t.bool(),
      },
      perm: "comms.domains",
    }),
    read(
      "mail.address.list",
      "Every address on the Space's domains: inbox addresses and aliases, with the inbox each lands in",
      {
        in: { ...pageIn, domainId: t.opt(id.domain) },
        out: { addresses: t.arr(addressRow), ...pageOut },
        perm: "comms.domains",
      },
    ),
    write(
      "mail.address.add",
      "Make an address on a Space domain. With an inbox it is an alias that delivers there; without one a shared inbox is made for it. Who may send as it is a share on the inbox (access.share)",
      {
        in: {
          domainId: id.domain,
          localPart: t.str({ description: "billing, support, hello", examples: ["billing"] }),
          mailboxId: t.opt(id.mailbox),
          title: t.opt(t.str()),
        },
        out: { address: addressRow },
        on: ["domain", "/domainId"],
        perm: "comms.domains",
        gate: { act: "send", when: "actor.kind != 'person'" },
        audit: "always",
        emits: ["inbound_route.saved", "mailbox.created", "mailbox.disconnected"],
        idem: "key",
        errors: ["validation.duplicate"],
      },
    ),
    write(
      "mail.address.move",
      "Point an address that exists at another inbox. Names the inbox it goes to now and the one it will go to; the person must be able to use the new inbox",
      {
        in: {
          domainId: id.domain,
          localPart: t.str({ examples: ["billing"] }),
          fromMailboxId: id.mailbox,
          mailboxId: id.mailbox,
        },
        out: { address: addressRow, from: t.str(), to: t.str() },
        on: ["domain", "/domainId"],
        perm: "comms.domains",
        audit: "always",
        emits: ["inbound_route.saved"],
        idem: "key",
        gate: { act: "send", when: "actor.kind != 'person'" },
        errors: ["validation.duplicate"],
      },
    ),
    outward(
      "mail.setup.test_send",
      "Send one short test email to an address you type, from an address on the default verified domain. It goes through mail.send, so limits, suppression and the Gate apply",
      {
        in: { to: email },
        out: {
          messageId: t.opt(emlId),
          status: t.enm("queued", "sent", "held", "suppressed"),
          from: email,
          note: t.opt(t.str()),
        },
        perm: "comms.domains",
        gate: "send",
        idem: "key",
        offline: "online",
        errors: ["validation.bad_input", "validation.precondition_failed"],
      },
    ),
    outward(
      "mail.configure",
      "Email setup, templates and inbox health: action status|test|smtp_*|address_*|monitor|template_*|doc_template_*",
      {
        in: {
          action: t.enm(
            "status",
            "test",
            "smtp_get",
            "smtp_set",
            "smtp_verify",
            "address_list",
            "address_add",
            "address_move",
            "monitor",
            "template_list",
            "template_get",
            "template_preview",
            "template_save",
            "template_reset",
            "doc_template_get",
            "doc_template_set",
            "doc_template_clear",
          ),
          key: t.opt(tplKey),
          documentId: t.opt(id.file),
          subject: t.opt(t.str()),
          text: t.opt(t.str()),
          recordType: t.opt(id.recordType),
          recordId: t.opt(id.record),
          vars: t.opt(t.rec()),
          to: t.opt(email),
          host: t.opt(t.str()),
          port: t.opt(t.int({ minimum: 1, maximum: 65535 })),
          security: t.opt(smtpSecurity),
          username: t.opt(t.str()),
          passwordHandle: t.opt(id.handle),
          domainId: t.opt(id.domain),
          localPart: t.opt(t.str()),
          mailboxId: t.opt(id.mailbox),
          fromMailboxId: t.opt(id.mailbox),
          title: t.opt(t.str()),
          nonce: t.opt(t.str()),
        },
        out: { result: t.json() },
        tool: "inbox",
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        offline: "online",
        idem: "natural",
        errors: [
          "validation.bad_input",
          "validation.not_found",
          "validation.duplicate",
          "validation.precondition_failed",
          "permission.no_grant",
        ],
      },
    ),
    // ---- the Space's own mail server (SMTP)
    read("mail.smtp.get", "The Space's mail server (SMTP) and its last test", {
      in: {},
      out: smtpState,
      perm: "comms.domains",
    }),
    write("mail.smtp.set", "Save the Space's SMTP server; password stays in the Vault", {
      in: {
        host: t.str({ examples: ["smtp.example.com"] }),
        port: t.int({ minimum: 1, maximum: 65535 }),
        security: t.opt(smtpSecurity),
        username: t.str(),
        passwordHandle: id.handle,
      },
      out: smtpState,
      perm: "comms.domains",
      audit: "always",
      gate: { act: "send", when: "actor.kind != 'person'" },
      idem: "natural",
      errors: ["validation.bad_input"],
    }),
    outward("mail.smtp.verify", "Test an SMTP server (sign in only, nothing sent); no input tests the saved one", {
      in: { ...smtpServer, passwordHandle: t.opt(id.handle) },
      out: {
        ok: t.bool(),
        reason: t.opt(t.enm("blocked", "refused", "unknown_host", "address", "auth", "tls", "failed")),
        message: t.str(),
        ms: t.int(),
      },
      perm: "comms.domains",
      gate: { act: "send", when: "mail.smtp_override(input)" },
      offline: "online",
      errors: ["validation.bad_input"],
    }),
    write("mail.domain.add", "Add a sending domain (resend, mailgun, smtp); returns the DNS records to publish", {
      in: { name: t.str({ examples: ["mail.example.com"] }), provider: sendProvider },
      out: { domain: domainRow, records: t.arr(dnsRecord) },
      perm: "comms.domains",
      gate: { act: "send", when: "actor.kind != 'person'" },
      emits: ["sending_domain.added"],
      idem: "key",
      tool: "inbox",
      errors: ["validation.duplicate", "provider.auth_failed", "validation.precondition_failed"],
    }),
    write("mail.domain.check", "Re-check SPF, DKIM and DMARC for a domain (mailauth) and ask the provider to verify", {
      in: { domainId: id.domain },
      out: { domain: domainRow, records: t.arr(dnsRecord) },
      on: ["domain", "/domainId"],
      perm: "comms.domains",
      emits: ["sending_domain.checked"],
      tool: "inbox",
    }),
    write("mail.domain.set_default", "Make a verified domain the default sender for Space sending", {
      in: { domainId: id.domain },
      out: { domain: domainRow },
      on: ["domain", "/domainId"],
      perm: "comms.domains",
      gate: { act: "send", when: "actor.kind != 'person'" },
      tool: "inbox",
      errors: ["validation.precondition_failed"],
    }),
    write("mail.domain.remove", "Remove a sending domain", {
      in: { domainId: id.domain },
      out: { removed: t.bool() },
      on: ["domain", "/domainId"],
      perm: "comms.domains",
      emits: ["sending_domain.removed"],
      audit: "always",
      gate: { act: "delete", when: "actor.kind != 'person'" },
      tool: "inbox",
    }),
    read("mail.route.list", "List inbound routes (address on a Space domain to a mailbox)", {
      in: { domainId: t.opt(id.domain), ...pageIn },
      out: { routes: t.arr(routeRow), ...pageOut },
      tool: "inbox",
    }),
    write(
      "mail.route.set",
      "Route an address on a Space domain (MX on the Space domain) to a mailbox through /hooks/mail",
      {
        in: {
          domainId: id.domain,
          localPart: t.str({ description: "hello, support or * for the catch-all" }),
          mailboxId: id.mailbox,
        },
        out: { route: routeRow },
        on: ["domain", "/domainId"],
        perm: "comms.domains",
        gate: { act: "send", when: "actor.kind != 'person'" },
        emits: ["inbound_route.saved"],
        idem: "key",
        tool: "inbox",
      },
    ),
    write("mail.route.remove", "Remove an inbound route", {
      in: { routeId: rteId, domainId: id.domain },
      out: { removed: t.bool() },
      on: ["domain", "/domainId"],
      perm: "comms.domains",
      gate: { act: "send", when: "actor.kind != 'person'" },
      emits: ["inbound_route.removed"],
      tool: "inbox",
    }),
  ],
  health: [
    health(
      "mail.sync",
      "Mailbox sync",
      "mail.health",
      "Open the mailbox, check the Google or Microsoft connection and press Sync now.",
      { pauses: ["sync"] },
    ),
  ],
  screens: [
    screen("mail.domains", "console", "ui:SendingDomains", {
      q: { domains: ["mail.domain.list", {}, true] },
      a: {
        add: ["mail.domain.add", { name: "/state/name", provider: "/state/provider" }],
        check: ["mail.domain.check", { domainId: "/state/domainId" }],
        default: ["mail.domain.set_default", { domainId: "/state/domainId" }],
        remove: ["mail.domain.remove", { domainId: "/state/domainId" }, "Remove this sending domain?"],
      },
      empty: "No sending domain yet",
      primary: "Add a domain",
      needs: ["comms.domains"],
    }),
    screen("mail.shared-inboxes", "console", "ui:SharedInboxes", {
      q: {
        mailboxes: ["mail.mailbox.list", { scope: "/state/scope", kind: "/state/kind" }, true],
        routes: ["mail.route.list", { domainId: "/state/domainId" }, true],
      },
      a: {
        create: ["mail.mailbox.create", { kind: "/state/kind", address: "/state/address", title: "/state/title" }],
        route: [
          "mail.route.set",
          { domainId: "/state/domainId", localPart: "/state/localPart", mailboxId: "/state/mailboxId" },
        ],
        privacy: ["mail.mailbox.set_privacy", { mailboxId: "/state/mailboxId", privacy: "/state/privacy" }],
      },
      empty: "No shared inboxes yet",
      primary: "New shared inbox",
      needs: ["connectors.manage"],
    }),
    screen("mail.templates", "console", "ui:EmailTemplates", {
      q: { templates: ["mail.configure", { action: "template_list" }, true] },
      a: {
        save: [
          "mail.configure",
          { action: "template_save", key: "/state/key", subject: "/state/subject", text: "/state/text" },
        ],
        reset: [
          "mail.configure",
          { action: "template_reset", key: "/state/key" },
          "Use the template that ships with Vyre?",
        ],
      },
      empty: "No templates yet",
      needs: ["comms.templates"],
    }),
    screen("mail.connections", "settings", "ui:MailConnections", {
      q: { mailboxes: ["mail.mailbox.list", { scope: "/state/scope" }, true] },
      a: {
        connect: ["mail.connect", { provider: "/state/provider", address: "/state/address" }],
        pause: ["mail.mailbox.pause", { mailboxId: "/state/mailboxId" }],
        resume: ["mail.mailbox.resume", { mailboxId: "/state/mailboxId" }],
        privacy: ["mail.mailbox.set_privacy", { mailboxId: "/state/mailboxId", privacy: "/state/privacy" }],
        sync: ["mail.sync_now", { mailboxId: "/state/mailboxId" }],
        disconnect: ["mail.mailbox.disconnect", { mailboxId: "/state/mailboxId" }, "Disconnect this mailbox?"],
      },
      empty: "No mailbox connected",
      primary: "Connect a mailbox",
    }),
    screen("mail.message-detail", "inbox", "ui:MessageDetail", {
      slot: "side",
      q: { message: ["mail.message.get", { messageId: "/state/messageId" }, true] },
      a: {
        private: ["mail.message.set_private", { messageId: "/state/messageId", isPrivate: "/state/isPrivate" }],
        save: ["mail.attachment.save", { messageId: "/state/messageId", attachmentId: "/state/attachmentId" }],
      },
      empty: "Select a message",
    }),
  ],
  settings: [
    setting("mail.provider", "space", "comms", "Space sending provider", t.enm("resend", "mailgun", "smtp"), "resend"),
    // Console > Messaging > Rules, sending limits. mail.send and telephony.send_sms read them (lib/send-limits.ts): over the daily limit a send is refused (send_cap_reached), outside the window or over the speed it is queued
    setting(
      "send.cap",
      "space",
      "comms",
      "Most messages the Space sends in a day",
      t.int({ minimum: 1, maximum: 100000 }),
      2000,
    ),
    setting(
      "send.window",
      "space",
      "comms",
      "When messages may leave, in the recipient's time zone",
      t.enm("8-20", "9-17", "any"),
      "8-20",
    ),
    setting(
      "send.throttle",
      "space",
      "comms",
      "How many messages leave in a minute",
      t.int({ minimum: 1, maximum: 600 }),
      20,
    ),
    setting(
      "comms.agents_may_send",
      "space",
      "comms",
      "Agents can send email, texts and calls for the person who asked",
      t.bool(),
      true,
    ),
  ],
});

// DECISION (main fix after #329): mail.message.erase is bound to the Space, like every other governance eraser: it needs policy.manage, and a message row the access snapshot has not registered as a resource
// would answer permission.not_found, which governance reads as "already gone" and leaves the message in the store.
const bound = bindInputs(manifest.capabilities ?? [], {
  messageId: { row: "mail_message" },
  mailboxId: { on: "mailbox" },
});
export default {
  ...manifest,
  capabilities: bound.map((c) =>
    c.name === "mail.message.erase" ? { ...c, resource: { type: "space" as const } } : c,
  ),
};
