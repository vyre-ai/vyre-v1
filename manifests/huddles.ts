// huddles (Huddles): the controls of a thread that is being spoken in. A huddle is a thread with voice on top (DESIGN-huddle.md): one live room per thread, the people and agents in it, who may speak, who is muted.
// DECISION: no second realtime session. A person's microphone still opens through talk.session (the existing speech-to-text token) on their own device, and what is said is a line in the thread (chat.post), which is the transcript
//   storage. This module holds only the room: who is in it, muted, speaking. An agent speaks through the same room: it calls huddles.speaking when its voice starts and stops.
// DECISION: the floor is one speaker. A person who starts speaking takes it from an agent (barge-in: the agent's speaking is cut and says so). An agent cannot take it from anyone.
// DECISION: huddles.bring of a person who is not a member (a phone number, an email, a link) is an outward act: gate act `send`, held for a person when an agent asks. Bringing a member or an agent who may already read the thread is not. Delivery of the ring
//   (phone, mail, link) is not here: this module records the invitation and emits huddle.invited, which carries no contact value.
// DECISION: mute and speaking are about the caller only. Nobody mutes another person from here; an agent that must be quiet is told in the thread.
import { defineManifest, ev, outward, read, t, write } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const huddleId = t.id("hud");
const partyKind = t.enm("person", "agent", "outside");
const via = t.enm("member", "phone", "email", "link");
const party = t.obj({
  who: t.str({ description: "Person or agent id; for an outside guest, a key made from how they were brought", examples: ["usr_a1b2c3"] }),
  kind: partyKind,
  name: t.opt(t.str()),
  muted: t.bool(),
  speaking: t.bool(),
  state: t.enm("invited", "in", "left"),
  broughtBy: t.opt(t.str()),
  joinedAt: t.opt(t.ts()),
  leftAt: t.opt(t.ts()),
});
// what a guest is shown of the room: no id of the chat, of who started it or of who brought whom
const guestParty = t.obj({
  who: t.str(),
  kind: partyKind,
  name: t.opt(t.str()),
  muted: t.bool(),
  speaking: t.bool(),
  state: t.enm("invited", "in", "left"),
  joinedAt: t.opt(t.ts()),
  leftAt: t.opt(t.ts()),
});
const guestRoom = t.obj({
  huddleId,
  state: t.enm("live", "ended"),
  startedAt: t.ts(),
  endedAt: t.opt(t.ts()),
  endReason: t.opt(t.enm("empty", "ended")),
  floor: t.opt(t.str()),
  parties: t.arr(guestParty),
});
const huddleRow = t.obj({
  huddleId,
  threadId: id.thread,
  state: t.enm("live", "ended"),
  startedBy: t.str(),
  startedAt: t.ts(),
  endedAt: t.opt(t.ts()),
  endReason: t.opt(t.enm("empty", "ended")),
  floor: t.opt(t.str({ description: "Who holds the floor now, if anyone" })),
  parties: t.arr(party),
});
const iceServers = t.obj({
  servers: t.arr(t.obj({ urls: t.arr(t.str()), username: t.str(), credential: t.str() })),
  ttl: t.int({ minimum: 0, description: "Seconds the credentials have left" }),
});
const errors = ["validation.not_found", "validation.precondition_failed"] as const;

export default defineManifest({
  id: "huddles",
  title: "Huddles",
  owner: "L5",

  events: [
    ev("huddle.started", "A huddle opened on a thread", {
      p: { huddleId, threadId: id.thread, by: t.str() },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "transcripts",
    }),
    ev("huddle.joined", "A person or agent is in the huddle", {
      p: { huddleId, who: t.str(), kind: partyKind, by: t.str() },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "transcripts",
    }),
    ev("huddle.invited", "An outside guest was brought; whoever delivers rings or sends the link reads the contact from the huddle, not from here", {
      p: { huddleId, who: t.str(), via, by: t.str() },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "transcripts",
    }),
    ev("huddle.left", "Someone left the huddle", {
      p: { huddleId, who: t.str(), kind: partyKind },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "transcripts",
    }),
    ev("huddle.muted", "Someone muted or unmuted themselves", {
      p: { huddleId, who: t.str(), on: t.bool() },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "run_logs",
    }),
    ev("huddle.speaking", "Who is speaking: a person or an agent started or stopped. cutOff is set on an agent a person talked over", {
      p: { huddleId, who: t.str(), kind: partyKind, on: t.bool(), cutOff: t.opt(t.bool()), floor: t.nullable(t.str()) },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "run_logs",
    }),
    ev("huddle.ended", "The huddle is over", {
      p: { huddleId, threadId: id.thread, reason: t.enm("empty", "ended") },
      subject: ["entity", "/huddleId"],
      vis: "participants",
      retention: "transcripts",
    }),
  ],

  capabilities: [
    write(
      "huddles.start",
      "Open this chat's huddle, or join it.",
      {
        in: { threadId: id.thread, agentIds: t.opt(t.arr(id.agent)) },
        out: { huddle: huddleRow, created: t.bool(), ice: t.opt(iceServers) },
        on: ["thread", "/threadId"],
        level: "use",
        emits: ["huddle.started", "huddle.joined"],
        tool: "chats",
        offline: "online",
        idem: "natural",
        errors: [...errors],
      },
    ),
    outward(
      "huddles.bring",
      "Bring a person or agent into this chat's huddle (opened if none), or a guest by email, phone or link (a guest is a send).",
      {
        in: {
          huddleId: t.opt(huddleId),
          via,
          member: t.opt(t.str({ description: "usr_ or agt_ id, for via member" })),
          contact: t.opt(t.str({ description: "phone or email" })),
          name: t.opt(t.str({ description: "What a guest is called in the huddle" })),
        },
        out: {
          huddle: huddleRow,
          delivery: t.enm("none", "link", "sent", "queued", "held", "failed"),
          link: t.opt(t.str({ description: "Only for via link: the address to hand over. A link sent by mail or text is never shown here" })),
        },
        level: "member",
        gate: { act: "send", when: "input.via != 'member'" },
        emits: ["huddle.joined", "huddle.invited", "huddle.speaking", "huddle.started"],
        tool: "chats",
        offline: "online",
        idem: "natural",
        errors: [...errors, "permission.no_grant"],
      },
    ),
    write(
      "huddles.say",
      "Say this aloud in the huddle you are in.",
      {
        in: { text: t.str(), idempotencyKey: t.str({ description: "A fresh id for this saying. The same id on a retry speaks and charges nothing twice" }) },
        out: {
          huddle: huddleRow,
          requestId: t.str(),
          sentences: t.int({ minimum: 0 }),
          characters: t.int({ minimum: 0 }),
          ms: t.int({ minimum: 0, description: "How long the audio plays" }),
          cut: t.bool({ description: "A person talked over it before it finished; what was not yet made was never asked for" }),
        },
        level: "member",
        emits: ["huddle.speaking", "huddle.left", "huddle.ended"],
        tool: "chats",
        offline: "online",
        idem: "key",
        rate: { n: 30, perSeconds: 60, scope: "principal" },
        errors: [...errors, "provider.auth_failed", "provider.rate_limited", "provider.unavailable", "provider.network"],
      },
    ),
    read(
      "huddles.ice",
      "The Space's own relay for your devices in this huddle: servers, a short-lived user name and password, and how long they last. Ask again before they run out. Empty when this Space has no relay to give",
      {
        in: { huddleId },
        emits: ["huddle.speaking"], out: { ice: t.nullable(iceServers) },
        level: "member",
        offline: "online",
        agent: false,
        rate: { n: 30, perSeconds: 60, scope: "principal" },
        errors: [...errors],
      },
    ),
    read(
      "huddles.beat",
      "Your page saying you are still in this huddle, every 20 seconds. When it stops for a minute you are taken out",
      {
        in: { huddleId },
        emits: ["huddle.speaking"], out: { ok: t.bool() },
        level: "member",
        offline: "online",
        agent: false,
        rate: { n: 30, perSeconds: 60, scope: "principal" },
        errors: [...errors],
      },
    ),
    read(
      "huddles.relay_check",
      "System: is this person still in this huddle? The Space's relay asks it at each request a device makes, so a credential stops when its owner leaves, a link is replaced or the huddle ends",
      {
        in: { huddleId, who: t.str() },
        out: { ok: t.bool() },
        level: "member",
        offline: "online",
        agent: false,
        errors: [...errors],
      },
    ),
    read(
      "huddles.relay_secret",
      "System: the secret the relay's credentials are made under, kept sealed in the Space; made the first time. Only the server asks",
      { in: {}, out: { secret: t.str() }, level: "member", offline: "online", agent: false },
    ),
    write(
      "huddles.signal",
      "Pass one offer, answer, candidate or goodbye from you to another person in the huddle, so your two devices can connect to each other (a mesh, up to 4 people). The room keeps nothing. delivered is how many of their open sockets got it",
      {
        in: {
          huddleId,
          to: t.str({ description: "The other person", examples: ["usr_a1b2c3"] }),
          kind: t.enm("offer", "answer", "ice", "bye"),
          data: t.opt(t.rec()),
        },
        emits: ["huddle.speaking"], out: { delivered: t.int({ minimum: 0 }) },
        level: "member",
        offline: "online",
        idem: "none",
        agent: false,
        rate: { n: 600, perSeconds: 60, scope: "principal" },
        errors: [...errors],
      },
    ),
    read(
      "huddles.guest_view",
      "Public, by a guest link: who the guest is in the room and the room, so the guest page can start. Any link that is not good gets the one refusal",
      {
        in: { token: t.str() },
        emits: ["huddle.speaking"], out: { me: t.json(), huddle: guestRoom, names: t.rec(t.str()) },
        level: "member",
        offline: "online",
        agent: false,
        rate: { n: 240, perSeconds: 60, scope: "space" },
        errors: ["auth.bad_credentials"],
      },
    ),
    write(
      "huddles.guest_act",
      "Public, by a guest link: join the room, pass an offer or a candidate to another person, mute, leave, or ask again for the relay credentials. A guest never reads or writes anything else",
      {
        in: {
          token: t.str(),
          op: t.enm("join", "signal", "mute", "leave", "ice"),
          name: t.opt(t.str()),
          to: t.opt(t.str()),
          kind: t.opt(t.enm("offer", "answer", "ice", "bye")),
          data: t.opt(t.rec()),
          on: t.opt(t.bool()),
        },
        out: { result: t.json() },
        level: "member",
        emits: ["huddle.joined", "huddle.left", "huddle.muted", "huddle.speaking", "huddle.ended"],
        offline: "online",
        idem: "none",
        agent: false,
        rate: { n: 600, perSeconds: 60, scope: "space" },
        errors: ["auth.bad_credentials", ...errors],
      },
    ),
    write("huddles.mute", "Mute or unmute yourself in the huddle.", {
      in: { huddleId: t.opt(huddleId), on: t.bool() },
      out: { huddle: huddleRow },
      level: "member",
      emits: ["huddle.muted", "huddle.speaking"],
      tool: "chats",
      offline: "online",
      idem: "natural",
      errors: [...errors],
    }),
    write("huddles.leave", "Leave this chat's huddle.", {
      in: { huddleId: t.opt(huddleId) },
      out: { huddle: huddleRow },
      level: "member",
      emits: ["huddle.left", "huddle.ended", "huddle.speaking"],
      tool: "chats",
      offline: "online",
      idem: "natural",
      errors: [...errors],
    }),
    write("huddles.heard", "Post one sentence said aloud in the huddle, as your own message, to whoever you spoke to.", {
      in: { huddleId, text: t.str({ maxLength: 4000 }) },
      out: { messageId: id.message },
      level: "member",
      emits: ["huddle.speaking"],
      offline: "online",
      idem: "key",
      rate: { n: 120, perSeconds: 60, scope: "principal" },
      errors: [...errors],
    }),
    write("huddles.read_reply", "Read an agent's written reply aloud in the huddle, once.", {
      in: { huddleId, messageId: id.message },
      out: { spoke: t.bool() },
      level: "member",
      emits: ["huddle.speaking", "huddle.left"],
      offline: "online",
      idem: "natural",
      rate: { n: 120, perSeconds: 60, scope: "principal" },
      errors: [...errors],
    }),
    write(
      "huddles.speaking",
      "Say that you started or stopped speaking.",
      {
        in: { huddleId: t.opt(huddleId), on: t.bool() },
        out: { huddle: huddleRow },
        level: "member",
        emits: ["huddle.speaking"],
        tool: "chats",
        offline: "online",
        idem: "natural",
        rate: { n: 240, perSeconds: 60, scope: "principal" },
        errors: [...errors],
      },
    ),
    read("huddles.get", "Who is in this chat's huddle, and who is speaking.", {
      in: { huddleId: t.opt(huddleId), threadId: t.opt(id.thread) },
      out: { huddle: t.nullable(huddleRow) },
      level: "member",
      tool: "chats",
      offline: "online",
      errors: [...errors],
    }),
  ],
});
