// talk (Talk): speak, and the words land in the composer. Transcription only, Deepgram or ElevenLabs, one provider seam in lib/talk.ts. A person's own key covers them; a Space key covers everyone. Own key wins.
// DECISION: talk_session mints a short-lived provider token for the page. It is a write because it uses a Vault item, it keeps nothing (idem none) and no agent ever sees it. Each session is an audit row, so use is attributed per person.
// DECISION: a Space key sits in a Restricted Shared folder (the same way the GitHub sign-in secret does): a Member has no Use on it, so no member, agent or process can fill or read it. Members reach it only through voice.session, which names no value.
// DECISION: a key enters through a person's press only: the first-press sheet or the talk_key card. talk.connect and talk.space.connect refuse an agent. An agent may post the card, change a person's own choices for them, and ask to change the Space's, which stops at the Gate.
import { block, defineManifest, ev, read, screen, t, write } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const scope = t.enm("mine", "space");
const source = t.enm("own", "space", "none");
const choice = t.obj({ id: t.str({ examples: ["nova-3"] }), label: t.str() });
const providerRow = t.obj({
  key: t.str({ examples: ["deepgram"] }),
  name: t.str(),
  keyUrl: t.str(),
  models: t.arr(choice),
  languages: t.arr(choice),
});
const status = {
  on: t.bool(),
  provider: t.str({ examples: ["deepgram"] }),
  language: t.str({ examples: ["multi"] }),
  model: t.str({ examples: ["nova-3"] }),
  source,
  spaceOn: t.bool(),
  speaks: t.bool({ description: "True when the Space has a voice that can speak (ElevenLabs, on): Read aloud is offered only then" }),
  mayManage: t.bool(),
  providers: t.arr(providerRow),
};
const spaceRow = {
  set: t.bool(),
  on: t.bool(),
  provider: t.opt(t.str({ examples: ["deepgram"] })),
  itemId: t.opt(id.vaultItem),
  setBy: t.opt(id.user),
  checkedAt: t.opt(t.ts()),
  state: t.opt(t.enm("ok", "failing")),
  peopleOwnKey: t.opt(t.int({ minimum: 0 })),
  keyed: t.opt(t.arr(t.str({ examples: ["deepgram"] }))),
};
const keyIn = {
  provider: t.str({ examples: ["deepgram"] }),
  fields: t.arr(t.obj({ key: t.str({ examples: ["api_key"] }), value: t.str(), secret: t.opt(t.bool()) })),
};
const providerErrors = [
  "provider.auth_failed",
  "provider.network",
  "provider.unavailable",
  "provider.rate_limited",
] as const;

export default defineManifest({
  id: "talk",
  title: "Talk",
  owner: "L7a",

  events: [
    ev("talk.configured", "A person's Talk choices changed", {
      p: { person: id.user, on: t.bool(), provider: t.str(), language: t.str(), model: t.str(), by: t.str() },
      subject: ["entity", "/person"],
      vis: "participants",
    }),
    ev("talk.connected", "A Talk key was added or replaced in the Vault (no value)", {
      p: { scope, provider: t.str(), by: t.str() },
      subject: ["entity", "/provider"],
      vis: "participants",
    }),
    ev("talk.disconnected", "A Talk key was removed", {
      p: { scope, provider: t.str(), by: t.str() },
      subject: ["entity", "/provider"],
      vis: "participants",
    }),
    ev("talk.space_changed", "Talk for everyone in the Space was turned on or off", {
      p: { on: t.bool(), by: t.str() },
      subject: ["entity", "/by"],
      retention: "audit",
    }),
    ev("talk.space_checked", "The Space key was checked with the provider", {
      p: { state: t.enm("ok", "failing") },
      subject: ["entity", "/state"],
    }),
  ],

  capabilities: [
    read(
      "talk.status",
      "Talk for the person asking: on or off, provider, language, model and what covers them (their own key, the Space key or nothing). Never a key",
      {
        in: {},
        out: status,
        tool: "meta",
        deferred: true,
        offline: "online",
      },
    ),
    write(
      "talk.configure",
      "Change a person's Talk: on or off, provider, language, model. An agent may do this for the person it acts for. Keys go through talk_ask_key",
      {
        gate: { act: "authority", scope: "keys", when: "talk.reroutes(input)" },
        in: {
          on: t.opt(t.bool()),
          provider: t.opt(t.str({ examples: ["deepgram"] })),
          language: t.opt(t.str({ examples: ["es"] })),
          model: t.opt(t.str({ examples: ["nova-3"] })),
        },
        out: status,
        emits: ["talk.configured"],
        tool: "meta",
        deferred: true,
        offline: "online",
      },
    ),
    write(
      "talk.connect",
      "A person adds or replaces their own Talk key: it is checked with the provider at once, then kept in their Mine folder. A person does this, never an agent",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        idem: "key",
        in: keyIn,
        out: status,
        emits: ["talk.connected"],
        audit: "sensitive",
        offline: "online",
        agent: false,
        errors: [...providerErrors],
      },
    ),
    write("talk.disconnect", "A person removes their own Talk key from the Vault", {
      in: {},
      out: status,
      emits: ["talk.disconnected"],
      audit: "sensitive",
      offline: "online",
      agent: false,
    }),
    write(
      "talk.session",
      "Open one Talk session: mints a short-lived provider token and the socket address. Own key first, then the Space key. Audited per person; the key itself never leaves the server",
      {
        idem: "none",
        in: {},
        out: {
          sessionId: t.str(),
          provider: t.str({ examples: ["deepgram"] }),
          url: t.str(),
          protocols: t.arr(t.str()),
          context: t.opt(t.str()),
          source: t.enm("own", "space"),
          expiresIn: t.int({ minimum: 1 }),
        },
        audit: "always",
        offline: "online",
        agent: false,
        rate: { n: 120, perSeconds: 60, scope: "principal" },
        errors: [...providerErrors, "validation.precondition_failed"],
      },
    ),
    write(
      "talk.speak",
      "System: one sentence of an agent's voice from the Space's ElevenLabs key, as 16 kHz mono 16-bit audio. Only a huddle asks (huddles.say); a person or an agent calling it directly is refused. The key never leaves the server",
      {
        idem: "key",
        in: {
          idempotencyKey: t.str({ description: "The sentence's own key (huddles.say passes the request id and the sentence number): a repeat returns the first audio and neither asks the voice nor meters again" }),
          text: t.str({ examples: ["Three items, about twelve minutes."] }),
          voice: t.str({ examples: ["21m00Tcm4TlvDq8ikWAM"] }),
          requestId: t.str({ description: "The request this sentence belongs to; the huddle meters its characters under it" }),
          model: t.opt(t.str({ examples: ["eleven_flash_v2_5"] })),
          threadId: t.opt(id.thread),
        },
        out: {
          requestId: t.str(),
          audio: t.opt(t.str({ description: "Base64 of the audio. Absent on a repeat of the same key: that sentence was already spoken, and the audio is not kept" })),
          spoken: t.opt(t.bool({ description: "True on a repeat: the sentence was already made and metered" })),
          format: t.opt(t.str({ examples: ["pcm_16000"] })),
          ms: t.opt(t.int({ minimum: 0 })),
          characters: t.int({ minimum: 0 }),
        },
        level: "member",
        audit: "always",
        offline: "online",
        agent: false,
        rate: { n: 120, perSeconds: 60, scope: "space" },
        errors: [...providerErrors, "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    write(
      "talk.read_aloud",
      "Read one sentence of a chat message aloud to the person asking, from the Space's ElevenLabs key, as 16 kHz mono 16-bit audio. Ask part by part; stop asking to stop. The key never leaves the server",
      {
        idem: "natural",
        in: { threadId: id.thread, messageId: id.message, seq: t.int({ description: "The message's place in its chat (threadSeq)" }), part: t.int({ minimum: 0, description: "Which sentence, from 0" }) },
        out: {
          part: t.int({ minimum: 0 }),
          parts: t.int({ minimum: 1 }),
          audio: t.str({ description: "Base64 of the audio" }),
          format: t.str({ examples: ["pcm_16000"] }),
          ms: t.int({ minimum: 0 }),
          cut: t.bool({ description: "True when the message is longer than what is read aloud" }),
        },
        level: "member",
        audit: "always",
        offline: "online",
        agent: false,
        rate: { n: 120, perSeconds: 60, scope: "principal" },
        errors: [...providerErrors, "validation.precondition_failed", "permission.no_grant"],
      },
    ),
    write(
      "talk.session_end",
      "Close a Talk session: its minutes are counted once at the provider's list price, in the chat it was opened from",
      {
        idem: "natural",
        in: { sessionId: t.str() },
        out: { minutes: t.int({ minimum: 0 }), recorded: t.bool() },
        offline: "online",
        agent: false,
        errors: ["validation.not_found"],
      },
    ),
    write(
      "talk.ask_key",
      "Post the secret card that asks for a Talk key in this chat: their own, or the Space's. The value goes straight to the Vault and never into the chat",
      {
        in: { scope: t.opt(scope), provider: t.opt(t.str({ examples: ["deepgram"] })) },
        out: { ok: t.bool() },
        tool: "meta",
        deferred: true,
        offline: "online",
        errors: ["validation.precondition_failed"],
      },
    ),

    read(
      "talk.space.status",
      "Talk for everyone in the Space: whether a key is set, on or off, who set it, when it was last checked and how many people use their own key",
      {
        in: {},
        out: spaceRow,
        perm: "policy.manage",
        tool: "meta",
        deferred: true,
        offline: "online",
      },
    ),
    write(
      "talk.space.connect",
      "An admin adds or replaces the key that covers everyone: it is checked at once, then kept in a Restricted Shared folder. A person does this, never an agent",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        idem: "key",
        in: keyIn,
        out: spaceRow,
        perm: "policy.manage",
        emits: ["talk.connected", "talk.space_changed"],
        audit: "always",
        offline: "online",
        agent: false,
        errors: [...providerErrors],
      },
    ),
    write(
      "talk.space.configure",
      "Turn Talk for everyone on or off, and pick which provider (Deepgram or ElevenLabs) covers people; its key must be added first. An agent's change stops at the Gate for someone who may approve it",
      {
        in: { on: t.opt(t.bool()), provider: t.opt(t.str({ examples: ["elevenlabs"] })) },
        out: spaceRow,
        perm: "policy.manage",
        gate: { act: "approve", when: "actor.kind != 'person'", reason: "Changes Talk for everyone in the Space" },
        emits: ["talk.space_changed"],
        audit: "always",
        tool: "meta",
        deferred: true,
        offline: "online",
        errors: ["validation.precondition_failed"],
      },
    ),
    write(
      "talk.space.check",
      "Check the Space key now: a real one-second grant against the provider the Space picked, with the key from the Vault",
      {
        in: {},
        out: spaceRow,
        perm: "policy.manage",
        emits: ["talk.space_checked"],
        tool: "meta",
        deferred: true,
        offline: "online",
        errors: ["validation.precondition_failed"],
      },
    ),
    write("talk.space.disconnect", "Remove the Space key from the Vault; people with their own key keep working", {
      in: {},
      out: spaceRow,
      perm: "policy.manage",
      gate: { act: "delete", when: "actor.kind != 'person'" },
      emits: ["talk.disconnected"],
      audit: "always",
      offline: "online",
      agent: false,
    }),
  ],

  screens: [
    screen("console.ai-voice", "console", "ui:ConsoleAiVoice", {
      q: { space: ["talk.space.status", {}, true], me: ["talk.status", {}, true] },
      a: { configure: ["talk.space.configure", {}], check: ["talk.space.check", {}] },
      needs: ["policy.manage"],
    }),
  ],

  blocks: [
    block(
      "talk_key",
      { provider: t.str({ examples: ["deepgram"] }), scope, hint: t.opt(t.str()) },
      "Add a Talk key: type it in the field above. It goes straight to the Vault and does not enter this chat.",
      {
        actions: [
          { key: "save", label: "Turn on Talk", cap: "talk.connect", input: { provider: "/provider" } },
          {
            key: "save_space",
            label: "Turn on for everyone",
            cap: "talk.space.connect",
            input: { provider: "/provider" },
          },
        ],
      },
    ),
  ],
});
