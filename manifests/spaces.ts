// spaces (lane L7a): Space profile, switcher data, stars and follows, onboarding checklist, the Personal versus Team matrix,
// export zip, leave, transfer, delete and the address (relay or own domain) switch.
// DECISION: the server knows only its own Space; spaces.switcher returns this Space's tile (name, logo, needs-you dot) and the client assembles the list from each Space session. No list of a person's Spaces is kept by us.
// DECISION: the skin default and the allowed AI accounts policy are settings rows written through settings.set; the profile fields are written by spaces.update.
// DECISION: skin keys are plain strings because the 13 skins live in the UI token set, not in a manifest.
import { defineManifest, entity, ev, read, screen, setting, t, write } from "../packages/contracts/src/index.ts";
import { id, ok, resourceRef, resourceType } from "./_common.ts";

const V = { level: "view" } as const;
const spaceRow = t.obj({
  id: id.space,
  name: t.str(),
  legalName: t.opt(t.str()),
  logoFileId: t.opt(id.file),
  kind: t.enm("personal", "team"),
  owner: id.user,
  fingerprint: t.str({ examples: ["ab12 cd34 ef56 7890"] }),
  address: t.obj({ mode: t.enm("relay", "own_domain", "device"), host: t.opt(t.str()) }),
  hostedOn: t.opt(t.str()),
  addresses: t.opt(t.arr(t.str())), // every public address the Space answers on (its first address and the allow-listed ones), so an app that signed in at one knows the others are the same Space
  defaults: t.rec(),
  createdAt: t.ts(),
  timezone: t.opt(t.str({ examples: ["America/Los_Angeles"] })), // the Space's time zone (an IANA name): every shared place reads times in it
  deletionAt: t.opt(t.ts()), // set while the Space is scheduled for deletion: when everything is removed unless an admin cancels
});
const stepKey = t.enm("photo_title", "connect_mailbox", "meet_assistant", "first_project", "import");
const flowKind = t.enm("personal", "team", "member");
const flowStep = t.str({ examples: ["ai"] });
const featureKey = t.enm("apps_public", "console", "webhooks", "always_on_runs", "sharing", "members");

export default defineManifest({
  id: "spaces",
  title: "Spaces",
  owner: "L7a",

  events: [
    ev("space.updated", "The Space profile changed (name, legal name, logo, defaults)", {
      p: { fields: t.arr(t.str()), by: t.str() },
      subject: ["entity", "/by"],
      trigger: { title: "The Space profile changes" },
      retention: "audit",
    }),
    ev(
      "space.address_changed",
      "The Space address moved between relay and an own domain; devices keep the pinned Space key",
      {
        p: { mode: t.enm("relay", "own_domain"), host: t.opt(t.str()), by: t.str() },
        subject: ["entity", "/mode"],
        retention: "audit",
      },
    ),
    ev("space.ownership_transferred", "Ownership moved to another person", {
      p: { from: id.user, to: id.user },
      subject: ["entity", "/to"],
      retention: "audit",
    }),
    ev("space.deleted", "The Space was deleted: its owner scheduled it and the date passed", {
      p: { by: id.user },
      subject: ["entity", "/by"],
      retention: "audit",
    }),
    ev(
      "space.deletion_scheduled",
      "The owner scheduled the Space for deletion; everything is removed on the date unless an admin cancels (every admin gets an Inbox line and an email)",
      {
        p: { by: id.user, at: t.ts() },
        subject: ["entity", "/by"],
        retention: "audit",
        notify: "space.deletion_scheduled",
      },
    ),
    ev(
      "space.deletion_cancelled",
      "An admin cancelled the scheduled deletion; the Space carries on (every admin gets an Inbox line and an email)",
      { p: { by: id.user }, subject: ["entity", "/by"], retention: "audit", notify: "space.deletion_cancelled" },
    ),
    ev("star.added", "Something was starred", {
      p: { person: id.user, resource: resourceRef },
      subject: ["entity", "/resource/id"],
      vis: "owner",
    }),
    ev("star.removed", "A star was removed", {
      p: { person: id.user, resource: resourceRef },
      subject: ["entity", "/resource/id"],
      vis: "owner",
    }),
    ev("follow.added", "Something was followed", {
      p: { person: id.user, resource: resourceRef },
      subject: ["entity", "/resource/id"],
      vis: "owner",
    }),
    ev("follow.removed", "A follow was removed", {
      p: { person: id.user, resource: resourceRef },
      subject: ["entity", "/resource/id"],
      vis: "owner",
    }),
    ev("onboarding.step_completed", "A first-run checklist step was done", {
      p: { person: id.user, step: stepKey },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
    ev("onboarding.dismissed", "The first-run checklist was dismissed", {
      p: { person: id.user },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
  ],

  capabilities: [
    read("spaces.get", "The Space profile: name, legal name, logo, address, hosting, defaults, kind", {
      level: "member",
      in: {},
      out: { space: spaceRow },
      tool: "meta",
    }),
    write(
      "spaces.timezone.set",
      "Set the Space time zone (an IANA name). Shared places read times in it; each person sees their own beside it. Deadlines keep their moment. An agent needs an admin to approve",
      {
        ...V,
        in: { timezone: t.str({ examples: ["America/Los_Angeles"] }) },
        out: { space: spaceRow },
        perm: "policy.manage",
        gate: { act: "approve", when: "actor.kind != 'person'", reason: "Changes how every time reads in the Space" },
        emits: ["space.updated"],
        audit: "always",
        tool: "meta",
        errors: ["validation.bad_input"],
      },
    ),
    write("spaces.update", "Change the Space name, legal name, logo or defaults", {
      ...V,
      gate: { act: "authority", scope: "access", when: "gate.by_actor(input)" },
      in: {
        name: t.opt(t.str()),
        legalName: t.opt(t.str()),
        logoFileId: t.opt(t.nullable(id.file)),
        defaults: t.opt(t.rec()),
      },
      out: { space: spaceRow },
      perm: "policy.manage",
      emits: ["space.updated"],
      audit: "always",
      tool: "meta",
    }),
    // the join and sign-in pages show the Space's face before sign-in, the way they show its name: anyone may ask
    read(
      "spaces.image",
      "The Space image for its faces (the rail tile, the switcher, the join and sign-in pages, invites): a data: address of the picture, sent only when it differs from the logoFileId the caller already shows",
      {
        caller: "anonymous",
        rate: { n: 60, perSeconds: 60, scope: "principal" },
        in: { known: t.opt(id.file) },
        out: { logoFileId: t.opt(id.file), image: t.opt(t.str({ description: "data:image/png;base64,..." })) },
      },
    ),
    read(
      "spaces.switcher",
      "This Space tile for the switcher: name, logo, kind, role, and whether it needs the person (red dot)",
      {
        level: "member",
        in: {},
        out: {
          name: t.str(),
          logoFileId: t.opt(id.file),
          kind: t.enm("personal", "team"),
          role: t.str(),
          needsYou: t.int({ minimum: 0 }),
          unread: t.int({ minimum: 0 }),
        },
        tool: "meta",
      },
    ),
    read(
      "spaces.mine",
      "The Spaces I am in, for the switcher: this Space, marked active (a Space knows only itself; the app adds the others it has signed in to)",
      {
        level: "member",
        in: {},
        out: {
          spaces: t.arr(
            t.obj({
              id: id.space,
              name: t.str(),
              kind: t.enm("personal", "team"),
              active: t.bool(),
              address: t.opt(t.str({ description: "The web address a person opens to reach the Space; none for a Space that runs only on a device" })),
            }),
          ),
        },
      },
    ),
    read("spaces.matrix","Which features work in this Space and which need a Team Space (the Personal matrix)", {
      ...V,
      in: {},
      out: {
        kind: t.enm("personal", "team"),
        features: t.arr(
          t.obj({ key: featureKey, available: t.bool(), line: t.opt(t.str({ examples: ["Needs a Team Space"] })) }),
        ),
      },
      tool: "meta",
    }),

    // ---- stars and follows (independent toggles)
    write("stars.toggle", "Star or unstar anything; starring a person or company offers Also follow", {
      ...V,
      in: { resource: resourceRef, on: t.bool(), alsoFollow: t.opt(t.bool()) },
      out: { starred: t.bool(), following: t.bool() },
      emits: ["star.added", "star.removed", "follow.added"],
      tool: "meta",
      offline: "queue",
    }),
    read("stars.list", "My starred things, newest first", {
      ...V,
      in: { type: t.opt(resourceType) },
      out: { stars: t.arr(t.obj({ resource: resourceRef, title: t.str(), at: t.ts() })) },
      tool: "meta",
    }),
    write("follows.toggle", "Follow or unfollow something so its updates reach my Inbox", {
      ...V,
      in: { resource: resourceRef, on: t.bool() },
      out: { following: t.bool() },
      emits: ["follow.added", "follow.removed"],
      tool: "meta",
      offline: "queue",
    }),
    read("follows.list", "What I follow", {
      ...V,
      in: { type: t.opt(resourceType) },
      out: { follows: t.arr(t.obj({ resource: resourceRef, title: t.str(), at: t.ts() })) },
      tool: "meta",
    }),

    // ---- onboarding checklist
    read("spaces.onboarding.get", "The first-run checklist for me: steps done, steps left", {
      ...V,
      in: {},
      out: { dismissed: t.bool(), steps: t.arr(t.obj({ key: stepKey, title: t.str(), done: t.bool() })) },
      tool: "meta",
    }),
    write(
      "spaces.onboarding.complete",
      "Mark a checklist step done (steps also complete themselves when the event happens)",
      { ...V, in: { step: stepKey }, out: ok, emits: ["onboarding.step_completed"], tool: "meta", offline: "queue" },
    ),
    read(
      "spaces.onboarding.flow",
      "My onboarding screen for one flow (personal, team or member): each step done or put off, and whether the screen has opened for me",
      {
        ...V,
        in: { flow: flowKind },
        out: {
          seen: t.bool(),
          steps: t.arr(t.obj({ key: flowStep, state: t.enm("done", "later") })),
          fresh: t.bool({
            description:
              "True while this person's account here is new (their first 7 days): only then does Getting Started show its chip and rows, so a long-used Space never shows it after an update",
          }),
        },
        tool: "meta",
      },
    ),
    write("spaces.onboarding.mark", "Mark an onboarding step done, put it off, or open it again", {
      ...V,
      in: { flow: flowKind, step: flowStep, state: t.enm("done", "later", "open") },
      out: ok,
      tool: "meta",
      offline: "queue",
    }),
    write(
      "spaces.onboarding.seen",
      "Note that the onboarding screen has opened for me once, so it does not open by itself again",
      { ...V, in: { flow: flowKind }, out: ok, tool: "meta", offline: "queue" },
    ),
    write("spaces.onboarding.dismiss", "Hide the checklist", {
      ...V,
      in: {},
      out: ok,
      emits: ["onboarding.dismissed"],
      tool: "meta",
      offline: "queue",
    }),

    // ---- export, leave, transfer, delete, address
    write(
      "spaces.export",
      "Owner one-click export: a zip of records, files, chats and settings; never secret values, never others' private chats or personal memory",
      {
        ...V,
        level: "manage",
        idem: "key",
        in: {},
        out: { runId: id.run },
        perm: "records.export",
        gate: { act: "send", when: "actor.kind != 'person'" },
        audit: "always",
        risk: "high",
        run: { kind: "space_export", stoppable: true },
        tool: "meta",
      },
    ),
    write(
      "spaces.leave",
      "Leave this Space; the local folder is wiped and the server stops serving this person (the owner must transfer first)",
      {
        ...V,
        in: { confirm: t.lit(true) },
        out: ok,
        emits: ["member.removed", "principal.suspended"],
        audit: "always",
        offline: "online",
        tool: "meta",
        errors: ["validation.precondition_failed"],
      },
    ),
    write("spaces.transfer_ownership", "Owner only: hand the Space to another person", {
      level: "manage",
      in: { to: id.user },
      out: ok,
      gate: { act: "transfer", when: "gate.by_actor(input)" },
      emits: ["space.ownership_transferred", "access.changed"],
      audit: "always",
      risk: "high",
      tool: "meta",
      team: true,
    }),
    read(
      "spaces.export_latest",
      "When the newest finished export of this Space was taken, or nothing when none was; Delete this Space asks for one from the last 24 hours",
      {
        ...V,
        level: "manage",
        in: {},
        out: { at: t.opt(t.ts()) },
        perm: "records.export",
        tool: "meta",
      },
    ),
    write(
      "spaces.delete",
      "Owner only: schedule the Space for deletion 14 days out after typing its legal name. Needs an export from the last 24 hours, or withoutExport. Everything keeps working until the date",
      {
        level: "manage",
        in: { confirmName: t.str(), withoutExport: t.opt(t.bool()) },
        out: { ...ok, deletionAt: t.ts() },
        emits: ["space.deletion_scheduled"],
        gate: { act: "delete", when: "actor.kind != 'person'" },
        audit: "always",
        risk: "high",
        tool: "meta",
        errors: ["validation.precondition_failed"],
      },
    ),
    write(
      "spaces.delete_cancel",
      "Owner or an admin: cancel the scheduled deletion with one click; the Space carries on and every admin is told",
      {
        level: "manage",
        in: {},
        out: ok,
        emits: ["space.deletion_cancelled"],
        audit: "always",
        tool: "meta",
        errors: ["validation.precondition_failed"],
      },
    ),
    write(
      "spaces.delete_due",
      "Host only: when the scheduled date has passed, remove the Space's data and stop serving it",
      {
        gate: { act: "authority", scope: "data", when: "gate.by_actor(input)" },
        ...V,
        in: {},
        out: { deleted: t.bool() },
        emits: ["space.deleted"],
        audit: "always",
        risk: "high",
        tool: "meta",
      },
    ),
    write(
      "spaces.switch_address",
      "Move the Space between the relay and an own domain; devices pin the Space key, so nobody is re-invited",
      {
        gate: { act: "authority", scope: "system", when: "gate.by_actor(input)" },
        level: "manage",
        in: { mode: t.enm("relay", "own_domain"), host: t.opt(t.str({ examples: ["team.example.com"] })) },
        out: { space: spaceRow },
        perm: "server.network",
        emits: ["space.address_changed"],
        audit: "always",
        risk: "high",
        tool: "engineer",
        team: true,
      },
    ),
  ],

  entities: [
    entity(
      "star",
      "spaces_star",
      "str_",
      { person: "person", resourceType: "choice", resourceId: "text", createdAt: "datetime" },
      "space",
      { ownerField: "person", sync: { profile: { desktop: "all", phone: "all", web: "all" } } },
    ),
    entity(
      "follow",
      "spaces_follow",
      "flw_",
      { person: "person", resourceType: "choice", resourceId: "text", createdAt: "datetime" },
      "space",
      { ownerField: "person", sync: { profile: { desktop: "all", phone: "all", web: "all" } } },
    ),
  ],

  screens: [
    screen("spaces.console", "console", "ui:ConsoleSpace", {
      needs: ["console.access"],
      q: { space: ["spaces.get"] },
      a: {
        cancel: ["spaces.delete_cancel"],
        update: [
          "spaces.update",
          {
            name: "/state/name",
            legalName: "/state/legalName",
            logoFileId: "/state/logoFileId",
            defaults: "/state/defaults",
          },
        ],
        export: ["spaces.export"],
        transfer: ["spaces.transfer_ownership", { to: "/state/to" }, "Hand the Space over?"],
        delete: [
          "spaces.delete",
          { confirmName: "/state/confirmName", withoutExport: "/state/withoutExport" },
          "Delete the Space for everyone?",
        ],
        address: ["spaces.switch_address", { mode: "/state/mode", host: "/state/host" }],
      },
    }),
    screen("spaces.settings_index", "settings", "ui:SettingsSpaces", {
      q: { tile: ["spaces.switcher"], space: ["spaces.get"] },
      a: { leave: ["spaces.leave", { confirm: "/state/confirm" }, "Leave this Space and wipe its local copy?"] },
    }),
    screen("spaces.onboarding", "home", "ui:OnboardingChecklist", {
      q: { checklist: ["spaces.onboarding.get"] },
      a: { done: ["spaces.onboarding.complete", { step: "/state/step" }], dismiss: ["spaces.onboarding.dismiss"] },
      empty: "You are all set",
    }),
    screen("spaces.switcher", "shell", "ui:SpaceSwitcher", { slot: "popover", q: { tile: ["spaces.switcher"] } }),
    screen("spaces.needs_team", "shell", "ui:NeedsTeamSpace", {
      q: { matrix: ["spaces.matrix"] },
      empty: "Needs a Team Space",
      primary: "Create or join a Team Space",
    }),
  ],

  settings: [setting("space.skin_default", "space", "console.space", "Default skin", t.str(), "classic")],
});
