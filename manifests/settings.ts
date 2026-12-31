// settings (lane L7a): the settings rows registry (settings.get, set, search), Copy from another Space and the Kit choice.
// The registry is generated from every module's settings[]; this module owns the read and write capabilities and the person rows
// for Profile, Appearance and Keyboard. Other modules own the rows that belong to them (notifications, models, memory, connections).
// DECISION: a setting value is opaque JSON validated by the SettingDef schema at call time, so value is t.json() here.
// DECISION: person-scope settings are per Space (each Space keeps its own profile and rules); Appearance skin is personal per Space.
// DECISION: Copy from another Space is two halves: copy_source reads the exportable profile through that other Space's session, copy_profile applies it here. Title is never copied.
import { defineManifest, ev, read, screen, setting, t, write } from "../packages/contracts/src/index.ts";
import { id } from "./_common.ts";

const V = { level: "view" } as const;
const contactChannel = t.enm("email", "phone");
const contactState = t.obj({ verified: t.bool(), canVerify: t.bool(), pending: t.bool() });
// The Vyre license (LICENSING.md): the check is in the kernel at the door; these three calls only show it and feed it. They are
// always open at the door (the "license." prefix), so a lapsed Space can still be renewed. Changing it is the same authority as updating the server.
const licenseState = t.enm("none", "active", "grace", "lapsed", "dev", "free");
const scope = t.enm("space", "person");
const settingRow = t.obj({
  key: t.str({ examples: ["profile.timezone"] }),
  scope,
  page: t.str({ examples: ["profile"] }),
  title: t.str(),
  value: t.json(),
  default: t.json(),
  source: t.enm("default", "space", "person"),
  floorable: t.bool(),
  floor: t.opt(t.json()),
  changedAt: t.opt(t.int({ description: "When the Space value was set (ms); given for privacy.hide_confidential, so a screen claims hiding only for what came after" })),
});
// a real key in the examples of the capabilities that take one (the generated examples read the schema's first example); event payloads stay as frozen
const key = t.str({ examples: ["appearance.mode"] });
const copyFields = t.enm("photo", "name", "handle", "timezone", "hours", "contact");
const kitChoice = t.obj({ space: t.nullable(id.kit), person: t.nullable(id.kit), effective: id.kit });

export default defineManifest({
  id: "settings",
  title: "Settings",
  owner: "L7a",

  events: [
    ev("license.changed", "A license was entered or installed (the state only, never the code or the file)", {
      p: { state: t.str({ maxLength: 16 }) },
      subject: ["entity", "/state"],
      retention: "audit",
    }),
    ev("settings.changed", "A setting changed (settings hold no secrets)", {
      p: { key: t.str(), scope, person: t.opt(id.user), before: t.json(), after: t.json(), by: t.str() },
      subject: ["entity", "/key"],
    }),
    ev(
      "settings.contact_code_sent",
      "A verification code was sent to my email or phone (the code is never in the log)",
      { p: { person: id.user, channel: t.enm("email", "phone") }, subject: ["entity", "/person"], retention: "audit" },
    ),
    ev("settings.contact_verified", "My email or phone was confirmed with its code", {
      p: { person: id.user, channel: t.enm("email", "phone") },
      subject: ["entity", "/person"],
      retention: "audit",
    }),
    ev("settings.contact_unverified", "My email or phone changed, so its tick went", {
      p: { person: id.user, channel: t.enm("email", "phone"), why: t.str() },
      subject: ["entity", "/person"],
      retention: "audit",
    }),
    ev(
      "settings.contact_code_failed",
      "A verification code was refused: wrong, expired, too many tries or not asked for",
      {
        p: { person: id.user, channel: t.enm("email", "phone"), reason: t.str() },
        subject: ["entity", "/person"],
        retention: "audit",
      },
    ),
    ev("settings.floor_changed", "The owner floor on a setting changed; nobody may go below it", {
      p: { key: t.str(), by: t.str() },
      subject: ["entity", "/key"],
      retention: "audit",
    }),
  ],

  capabilities: [
    read("license.status", "The Space's license: state, who it is for, seats, when it ends, the notice to show, and what activation sends", {
      out: {
        state: licenseState,
        customer: t.opt(t.str()),
        seats: t.opt(t.int()),
        features: t.arr(t.str()),
        expiresAt: t.opt(t.ts()),
        graceDaysLeft: t.opt(t.int()),
        notice: t.opt(t.str({ description: "A plain sentence to show everyone while the license is not active; absent when it is" })),
        spaceKey: t.str({ description: "The Space's public key. Support asks for it to make a file for an offline Space" }),
        sends: t.str({ description: "What activation and renewal send to Vyre, in words to show next to the license" }),
        lastTry: t.opt(t.obj({ at: t.ts(), ok: t.bool(), text: t.str() })),
      },
      perm: null,
    }),
    write("license.activate", "Activate this Space with a Vyre license code (sends code, public key, seats, version)", {
      gate: { act: "authority", scope: "system", when: "gate.by_actor(input)" },
      in: { code: t.str({ minLength: 16, maxLength: 64 }) },
      out: { state: licenseState },
      // Activating again with the same code is safe: the service gives the same Space the same license, so a repeat is a refresh, not a second activation.
      idem: "natural",
      perm: "server.update",
      level: "manage",
      risk: "medium",
      audit: "always",
      emits: ["license.changed"],
    }),
    write("license.install", "Install a license file Vyre sent, for a Space that cannot reach Vyre", {
      gate: { act: "authority", scope: "system", when: "gate.by_actor(input)" },
      in: { file: t.str({ minLength: 2, maxLength: 16384 }) },
      out: { state: licenseState },
      // Installing the same file twice leaves the same license: it is checked and kept by what it says, not by how often it is sent.
      idem: "natural",
      perm: "server.update",
      level: "manage",
      risk: "medium",
      audit: "always",
      emits: ["license.changed"],
    }),
    read(
      "settings.contact.status",
      "Whether my email and phone are verified, whether a code is waiting, and whether this Space can send one (no phone line: no Verify)",
      {
        ...V,
        in: {},
        out: { email: contactState, phone: contactState },
        tool: "meta",
      },
    ),
    write(
      "settings.contact.verify_start",
      "Send a 6-digit code to my email or phone through the Space mail sender or its phone line; it lasts 10 minutes, 3 an hour",
      {
        ...V,
        in: { channel: contactChannel },
        out: { sent: t.bool(), verified: t.bool(), expiresAt: t.int() },
        emits: ["settings.contact_code_sent"],
        audit: "always",
        tool: "meta",
        errors: ["validation.precondition_failed", "rate_limit.exceeded"],
      },
    ),
    write("settings.contact.verify_confirm", "Confirm the code that was sent; the tick shows only after this", {
      ...V,
      in: { channel: contactChannel, code: t.str({ minLength: 4, maxLength: 12 }) },
      out: { verified: t.bool() },
      emits: ["settings.contact_verified", "settings.contact_code_failed"],
      audit: "always",
      tool: "meta",
      errors: ["auth.invalid_code", "auth.expired", "validation.precondition_failed", "rate_limit.exceeded"],
    }),
    read("settings.pages", "The settings pages a person has, with row counts", {
      level: "member",
      in: {},
      out: {
        pages: t.arr(
          t.obj({ key: t.str(), title: t.str(), group: t.enm("you", "space"), rows: t.int({ minimum: 0 }) }),
        ),
      },
      tool: "meta",
    }),
    read("settings.list", "Rows of one page (or all) with the value that applies to me", {
      ...V,
      in: { page: t.opt(t.str()), scope: t.opt(scope) },
      out: { rows: t.arr(settingRow) },
      tool: "meta",
    }),
    read("settings.get", "One setting with its value, default and floor", {
      ...V,
      in: { key },
      out: { row: settingRow },
      tool: "meta",
    }),
    write(
      "settings.set",
      "Change one of my settings; saves as made and returns the previous value so Undo is one call",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        ...V,
        in: { key, value: t.json() },
        out: { row: settingRow, previous: t.json() },
        emits: ["settings.changed", "settings.contact_unverified"],
        tool: "meta",
        offline: "queue",
        errors: ["validation.field_locked"],
      },
    ),
    write("settings.reset", "Put one of my settings back to the Space default", {
      gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
      ...V,
      in: { key },
      out: { row: settingRow },
      emits: ["settings.changed", "settings.contact_unverified"],
      tool: "meta",
      offline: "queue",
    }),
    write(
      "settings.set_space",
      "Change a Space-wide setting (the permission of the row decides who may; policy.manage by default)",
      {
        ...V,
        in: { key, value: t.json() },
        out: { row: settingRow, previous: t.json() },
        perm: "policy.manage",
        emits: ["settings.changed"],
        audit: "always",
        tool: "engineer",
        // the settings that decide how the whole Space sends email (mail.provider) how much its agents may spend (engine.space_budget) and whether they may work without asking (gate.work_without_asking) are held for an agent; every other setting is as before
        gate: { act: "authority", scope: "money", when: "settings.agent_changes_held(input)" },
        errors: ["validation.field_locked"],
      },
    ),
    write("settings.reset_space", "Put a Space-wide setting back to its shipped default", {
      ...V,
      in: { key },
      out: { row: settingRow },
      perm: "policy.manage",
      emits: ["settings.changed"],
      audit: "always",
      tool: "engineer",
      gate: { act: "authority", scope: "money", when: "settings.agent_changes_held(input)" },
    }),
    read("settings.search", "Find settings rows by words (Cmd-F)", {
      ...V,
      in: { q: t.str() },
      out: { rows: t.arr(t.obj({ key: t.str(), page: t.str(), title: t.str(), score: t.num() })) },
      tool: "meta",
    }),
    write(
      "settings.floor_set",
      "Owner floor: set the least strict value anyone in the Space may choose for a floorable setting",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        ...V,
        in: { key, floor: t.json() },
        out: { row: settingRow },
        perm: "policy.manage",
        emits: ["settings.floor_changed"],
        audit: "always",
        risk: "high",
        tool: "engineer",
        team: true,
      },
    ),

    // A teammate's time zone and working hours, as they set them (lane l-agentdm): public by nature, so an agent can tell when a message reaches them during their day. Nothing else of theirs.
    read(
      "settings.public_of",
      "A teammate's time zone, working hours, pronouns, title and a public phone, only when they set them themselves",
      {
        ...V,
        in: { personId: id.user },
        level: "view",
        tool: "agents",
        mcpName: "teammate_about",
        deferred: true,
        agent: { planMode: "allowed" },
        out: {
          timezone: t.opt(t.str()),
          hours: t.opt(t.obj({ days: t.arr(t.int({ minimum: 0, maximum: 6 })), from: t.str(), to: t.str() })),
          pronouns: t.opt(t.str()),
          title: t.opt(t.str()),
          phone: t.opt(t.str()),
        },
      },
    ),

    // ---- Copy from another Space
    read(
      "settings.copy_source",
      "Profile values of mine that may be copied into another Space: photo, name, handle, time zone and hours, contact (title never)",
      {
        ...V,
        in: {},
        out: {
          photoFileId: t.opt(id.file),
          name: t.opt(t.str()),
          handle: t.opt(t.str()),
          timezone: t.opt(t.str()),
          hours: t.opt(t.json()),
          contact: t.opt(t.obj({ email: t.opt(t.str()), phone: t.opt(t.str()) })),
        },
        tool: "meta",
      },
    ),
    write(
      "settings.copy_profile",
      "Apply values read from another Space to my profile here; the title is never copied",
      {
        ...V,
        in: { fields: t.arr(copyFields), values: t.rec() },
        out: { applied: t.arr(copyFields) },
        emits: ["settings.changed", "settings.contact_unverified"],
        tool: "meta",
        offline: "queue",
        errors: ["validation.bad_input"],
      },
    ),

    // ---- Kit choice (chosen per Space or per person)
    read("settings.kit.get", "The Kit chosen for this Space, my own choice, and the one in effect", {
      level: "member",
      in: {},
      out: { kit: kitChoice },
      tool: "meta",
    }),
    write("settings.kit.set_mine", "Choose my own Kit for this Space (null follows the Space)", {
      ...V,
      in: { kitId: t.nullable(id.kit) },
      out: { kit: kitChoice },
      emits: ["settings.changed"],
      tool: "meta",
      offline: "queue",
    }),
    write("settings.kit.set_space", "Choose the Kit for the whole Space", {
      gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
      ...V,
      in: { kitId: id.kit },
      out: { kit: kitChoice },
      perm: "kits.install",
      emits: ["settings.changed"],
      audit: "always",
      tool: "meta",
      team: true,
    }),
  ],

  screens: [
    screen("settings.page", "settings", "ui:SettingsPage", {
      q: { pages: ["settings.pages"], rows: ["settings.list", { page: "/state/page" }] },
      a: {
        set: ["settings.set", { key: "/state/key", value: "/state/value" }],
        reset: ["settings.reset", { key: "/state/key" }],
      },
      empty: "Nothing to set here",
    }),
    screen("settings.search", "settings", "ui:SettingsSearch", {
      slot: "popover",
      q: { hits: ["settings.search", { q: "/state/query" }] },
      empty: "No setting matches",
    }),
    screen("settings.copy_profile", "settings", "ui:CopyFromSpace", {
      slot: "sheet",
      q: { source: ["settings.copy_source"] },
      a: { apply: ["settings.copy_profile", { fields: "/state/fields", values: "/state/values" }] },
    }),
    screen("settings.kit", "settings", "ui:KitChoice", {
      slot: "sheet",
      q: { kit: ["settings.kit.get"] },
      a: {
        mine: ["settings.kit.set_mine", { kitId: "/state/kitId" }],
        space: ["settings.kit.set_space", { kitId: "/state/kitId" }],
      },
    }),
  ],

  settings: [
    setting(
      "security.terminal_mode",
      "person",
      "This computer",
      "Terminal prompts on this computer (Ask, Allow or Auto; one value per Space)",
      t.obj({ base: t.enm("ask", "allow", "auto"), spaces: t.rec(t.enm("ask", "allow", "auto")) }),
      { base: "ask", spaces: {} },
      { floorable: true },
    ),
    setting(
      "security.chrome_mode",
      "person",
      "This computer",
      "Chrome prompts on this computer (Ask, Allow or Auto; one value per Space)",
      t.obj({ base: t.enm("ask", "allow", "auto"), spaces: t.rec(t.enm("ask", "allow", "auto")) }),
      { base: "ask", spaces: {} },
      { floorable: true },
    ),
    setting(
      "security.team_agents_on_my_computer",
      "person",
      "This computer",
      "Let team agents use my terminal (per Space, locked to a work folder)",
      t.rec(t.bool()),
      {},
    ),
    setting(
      "chrome.agents_use_my_browser",
      "person",
      "This computer",
      "Let agents use my Chrome (per Space, only that Space agents, with a visible indicator)",
      t.rec(t.bool()),
      {},
    ),
    setting("profile.display_name", "person", "profile", "Name", t.str(), ""),
    setting("profile.handle", "person", "profile", "Handle", t.str({ pattern: "^([a-z0-9_.-]{2,32})?$" }), ""),
    setting("profile.title", "person", "profile", "Title", t.str(), ""),
    setting("profile.photo", "person", "profile", "Photo", t.nullable(id.file), null),
    setting(
      "profile.pronouns",
      "person",
      "profile",
      "Pronouns",
      t.str({ maxLength: 40, description: "Optional, in the person's own words; Vyre never guesses them" }),
      "",
    ),
    setting("profile.timezone", "person", "profile", "Time zone", t.str({ examples: ["Asia/Karachi"] }), "UTC"),
    setting(
      "profile.working_hours",
      "person",
      "profile",
      "Working hours",
      t.obj({
        days: t.arr(t.int({ minimum: 0, maximum: 6 })),
        from: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$" }),
        to: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$" }),
      }),
      { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00" },
    ),
    setting(
      "profile.public_phone",
      "person",
      "profile",
      "Phone teammates can call",
      t.str({
        maxLength: 32,
        description:
          "Optional: shown to teammates, and Call appears on the profile only when it is set and the Space has telephony",
      }),
      "",
    ),
    setting(
      "profile.contact",
      "person",
      "profile",
      "Contact",
      t.obj({ email: t.opt(t.str()), phone: t.opt(t.str()) }),
      {},
    ),
    setting("appearance.skin", "person", "appearance", "Skin", t.str(), "classic"),
    setting("appearance.look", "person", "appearance", "Look", t.json(), {}),
    setting("reports.send", "person", "privacy", "Send problem reports to Vyre", t.bool(), true),
    setting("privacy.hide_confidential", "space", "privacy", "Hide confidential info from AI", t.bool(), false, { floorable: true }),
    setting("kit.person_choice", "person", "appearance", "My Kit", t.nullable(id.kit), null),
    setting("kit.space_choice", "space", "spaces", "Space Kit", t.nullable(id.kit), null),
    setting(
      "search.provider",
      "space",
      "spaces",
      "Web search for agents (the default needs no key; Brave Search or Bing use the Space's own key)",
      t.enm("default", "brave", "bing"),
      "default",
    ),
    setting(
      "search.key",
      "space",
      "spaces",
      "Web search key: the Vault handle of the key, never the key itself",
      t.str({ maxLength: 120, examples: ["#Brave_Search.api_key"] }),
      "",
    ),
  ],
});
