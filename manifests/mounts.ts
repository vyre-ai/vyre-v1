// mounts (lane L4): Google Shared Drives and folders, SharePoint libraries and OneDrive folders, folders on a person's computer, and GitHub repositories as normal folders (spec 2.16 Mounts, architecture 7.5 and 8.5).
// A mount is a real directory on the host synced by the mount engine; access never widens (the provider decides what a person opens, Vyre grants narrow it).
// DECISION: local folder mounts default to a server copy (private to the person, shareable); live_only keeps no server copy and is read only while the computer is online (provisional b17).
// DECISION: a cloud mount (Drive, SharePoint, OneDrive) is live by default: the tree and metadata come from the provider, content is fetched when a file is opened and cached by the provider's version (live_only); server_copy stays a choice. Existing mounts keep their mode.
// DECISION: writes to a cloud mount are conditional on the revision they were based on; a file that moved on is never overwritten, the Vyre edit is kept beside it as "<name> (<who>'s edit)".
// DECISION: GitHub mounts are clones made through the git module with the installation token; mounts.add hands the clone to git and registers the mount.
// DECISION: mounts.browse is a read although it calls the provider, because it only lists names the person can already open there.
import {
  create,
  defineManifest,
  ev,
  health,
  outward,
  read,
  screen,
  setting,
  t,
  write,
} from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut, runStarted } from "./_common.ts";

const kind = t.enm("google_drive", "sharepoint", "onedrive", "dropbox", "local", "github");
const mode = t.enm("server_copy", "live_only");
const person = t.obj({ name: t.opt(t.str()), email: t.opt(t.str()) });

const source = t.obj({
  kind,
  connectionId: t.opt(id.connection),
  ref: t.opt(
    t.str({
      description: "Drive or folder id, library path, Dropbox folder id or / for all of Dropbox, or owner/repo",
    }),
  ),
  path: t.opt(t.str()),
  branch: t.opt(t.str()),
  deviceId: t.opt(id.device),
  localPath: t.opt(t.str({ description: "Path on the device; only the device sees it" })),
});

const mountRow = t.obj({
  mountId: id.mount,
  folderId: id.folder,
  kind,
  provider: t.str({ examples: ["Google Drive"] }),
  ref: t.opt(t.str()),
  name: t.str(),
  state: t.enm("idle", "syncing", "paused", "failing", "device_offline"),
  mode,
  reviewChanges: t.bool(),
  lagSeconds: t.opt(t.int({ minimum: 0 })),
  lastSyncAt: t.opt(t.ts()),
  pendingChanges: t.int({ minimum: 0 }),
  conflicts: t.int({ minimum: 0 }),
  /** Vyre does not send changes to the provider for this mount (a choice, or a mount made before write-back) */
  readOnly: t.bool(),
  /** a mount made before write-back existed: it stays read only until its owner turns two-way on */
  twoWayOffer: t.opt(t.bool()),
  /** a listing larger than one sync is still being read: how many items were seen so far */
  scanned: t.opt(t.int({ minimum: 0 })),
  fromDevice: t.opt(t.str({ examples: ["Ilian's MacBook"] })),
  // where a computer folder is on that computer; only its owner is told
  localPath: t.opt(t.str()),
  error: t.opt(t.str()),
  // items the last pass could not bring in (a name Files cannot hold, a refused file): the mount is not failing for them; the list says why for each
  skippedCount: t.opt(t.int({ minimum: 1 })),
  skipped: t.opt(
    t.arr(t.obj({ name: t.str({ description: "The name the provider gives it" }), reason: t.str() }), {
      maxItems: 200,
    }),
  ),
  // live: changes arrive on their own (a push channel, or an app polling every 30 s); false reads as Synced <lastSyncAt>
  live: t.opt(t.bool()),
  liveVia: t.opt(t.enm("push", "poll")),
});

const fileSource = t.obj({
  mountId: id.mount,
  provider: t.str(),
  remoteId: t.str(),
  cached: t.bool(),
  conflict: t.bool(),
  revisionId: t.opt(t.str()),
  modifiedAt: t.opt(t.ts()),
  lastEditedBy: t.opt(person),
  /** the signed-in person may not change this file at the provider: the viewer shows it as view only before they type */
  viewOnly: t.opt(t.bool()),
  /** a change made in Vyre has not reached the provider yet, with the reason in words a person can read */
  notSent: t.opt(t.obj({ reason: t.str(), goneThere: t.opt(t.bool()) })),
  /** this person's save goes out under another person's connection (the one who connected the folder): who, so the page can say it */
  writesAs: t.opt(t.obj({ by: t.str(), email: t.opt(t.str()) })),
  /** the file changed at the provider after the edit's base: who changed it there and when, when the provider says */
  changedThere: t.opt(t.obj({ by: t.opt(person), at: t.opt(t.ts()) })),
});

const revision = t.obj({
  revisionId: t.str(),
  at: t.opt(t.ts()),
  size: t.opt(t.int({ minimum: 0 })),
  current: t.bool(),
  by: t.opt(t.obj({ name: t.opt(t.str()), email: t.opt(t.str()), actor: t.opt(t.str()) })),
});

const fileLink = t.obj({
  mountId: id.mount,
  kind,
  type: t.enm(
    "google_doc",
    "google_sheet",
    "google_slides",
    "google_file",
    "word",
    "excel",
    "powerpoint",
    "sharepoint_file",
    "onedrive_file",
    "dropbox_file",
  ),
  openIn: t.str({ examples: ["Google Docs"] }),
  webUrl: t.str(),
  edit: t.arr(t.enm("replace_text", "insert_text", "read_cells", "write_cells", "append_rows")),
});

const browseItem = t.obj({
  ref: t.str(),
  name: t.str(),
  isFolder: t.bool(),
  path: t.opt(t.str()),
  shared: t.opt(t.bool()),
});

export default defineManifest({
  id: "mounts",
  title: "Mounts",
  owner: "L4",
  events: [
    ev("folder.mounted", "A drive, library, local folder or repository was mounted as a folder", {
      p: { mountId: id.mount, folderId: id.folder, kind, by: t.str() },
      subject: ["folder", "/folderId"],
      trigger: { title: "A folder is mounted", fields: ["/kind"] },
    }),
    ev("mount.updated", "Mount options changed", {
      p: { mountId: id.mount, folderId: id.folder, fields: t.arr(t.str()) },
      subject: ["folder", "/folderId"],
    }),
    ev("mount.removed", "A mount was removed", {
      p: { mountId: id.mount, folderId: id.folder, keptCopy: t.bool() },
      subject: ["folder", "/folderId"],
    }),
    ev("mount.synced", "A mount sync pass finished", {
      p: { mountId: id.mount, folderId: id.folder, pulled: t.int(), pushed: t.int(), conflicts: t.int(), ms: t.int() },
      subject: ["folder", "/folderId"],
      replay: "stub",
    }),
    ev("mount.failed", "A mount sync failed and needs attention", {
      p: { mountId: id.mount, folderId: id.folder, error: t.str() },
      subject: ["folder", "/folderId"],
      notify: "sync.attention",
    }),
    ev(
      "mount.conflict",
      "A file changed at the provider while an edit in Vyre waited to go out; nothing was overwritten, and the edit waits in Vyre for the person to keep both or use theirs",
      {
        p: { mountId: id.mount, folderId: id.folder, fileId: id.file, name: t.str(), keptAs: t.opt(t.str()) },
        subject: ["folder", "/folderId"],
        notify: "sync.attention",
      },
    ),
    ev("mount.file_sent", "An edit made in Vyre went out to the provider as a new revision (who made it is in by)", {
      p: {
        mountId: id.mount,
        folderId: id.folder,
        fileId: id.file,
        name: t.str(),
        revisionId: t.opt(t.str()),
        by: t.str(),
      },
      subject: ["folder", "/folderId"],
    }),
    ev("mount.paused", "A mount was paused", {
      p: { mountId: id.mount, folderId: id.folder },
      subject: ["folder", "/folderId"],
    }),
    ev("mount.resumed", "A paused mount resumed", {
      p: { mountId: id.mount, folderId: id.folder },
      subject: ["folder", "/folderId"],
    }),
  ],
  capabilities: [
    create("mounts.database_add", "Connect a Postgres database as a drive; its address comes from a Vault item", {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: { into: id.folder, name: t.str({ minLength: 1, maxLength: 120 }), vaultItem: t.str({ description: "The Vault item holding the postgres:// address" }) },
      out: { databaseId: t.str() },
      perm: null,
      audit: "always",
      errors: ["provider.unavailable", "provider.network", "validation.precondition_failed", "internal.unavailable"],
    }),
    read("mounts.database_list", "List the connected databases the caller can see", {
      in: {},
      out: { databases: t.arr(t.obj({ databaseId: t.str(), folderId: id.folder, name: t.str() })) },
      tool: "files",
      label: "filter",
    }),
    read("mounts.database_tables", "List the tables inside a connected database", {
      in: { databaseId: t.str() },
      out: { name: t.str(), tables: t.arr(t.obj({ id: t.str(), schema: t.str(), name: t.str() })) },
      tool: "files",
      errors: ["validation.not_found", "provider.unavailable", "provider.network", "internal.unavailable"],
    }),
    read("mounts.database_rows", "Read a page of a database table (outside text)", {
      in: { databaseId: t.str(), table: t.str(), offset: t.opt(t.int({ minimum: 0 })) },
      out: { columns: t.arr(t.obj({ name: t.str(), type: t.str(), key: t.bool() })), rows: t.arr(t.arr(t.json())), more: t.bool(), canChange: t.bool() },
      tool: "files",
      errors: ["validation.not_found", "provider.unavailable", "provider.network", "internal.unavailable"],
    }),
    outward("mounts.database_change", "Change one database row, named by its whole key", {
      in: { databaseId: t.str(), table: t.str(), key: t.json(), set: t.json() },
      out: { changed: t.int({ minimum: 0 }) },
      perm: null,
      gate: "post",
      tool: "files",
      deferred: true,
      errors: ["validation.not_found", "validation.precondition_failed", "internal.unavailable"],
    }),
    write("mounts.database_remove", "Disconnect a database; nothing in the database changes", {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: { databaseId: t.str() },
      out: { removed: t.bool() },
      perm: null,
      idem: "natural",
      errors: ["validation.not_found"],
    }),
    read("mounts.browse", "Browse a drive, library, Dropbox folder or repository search to pick what to mount", {
      in: { kind, connectionId: t.opt(id.connection), parent: t.opt(t.str()), q: t.opt(t.str()), ...pageIn },
      out: { items: t.arr(browseItem), ...pageOut },
      tool: "files",
      errors: ["provider.auth_failed", "provider.unavailable"],
    }),
    read("mounts.list", "List mounts the caller can see", {
      in: { kind: t.opt(kind), ...pageIn },
      out: { mounts: t.arr(mountRow), ...pageOut },
      tool: "files",
      label: "filter",
    }),
    // owner ruling 3 Nov: a CLI engine on the person's own computer works in the folders the person added to Vyre from that computer (modules/engine/sandbox.ts). Host only: the engine asks as each process starts.
    read(
      "mounts.engine_folders",
      "System: local folders a person mounted, with their paths, for their CLI engine",
      {
        in: { person: id.user, folderId: t.opt(id.folder) },
        out: {
          // asked about one folder: it is on another person's computer
          theirs: t.opt(t.bool()),
          // it was on a computer only and has been removed from Vyre
          removed: t.opt(t.bool()),
          folders: t.arr(
            t.obj({
              mountId: id.mount,
              folderId: id.folder,
              deviceId: t.opt(t.str()),
              name: t.opt(t.str()),
              path: t.str({ examples: ["/Users/dana/code/site"] }),
            }),
          ),
        },
      },
    ),
    read("mounts.get", "Read one mount: state, lag, pending changes and conflicts (the sync line of a folder)", {
      in: { mountId: id.mount },
      out: { mount: mountRow },
      tool: "files",
      label: "check",
    }),
    create(
      "mounts.add",
      "Mount a Drive, SharePoint, OneDrive, Dropbox, local or GitHub folder into the tree; first sync is a Run",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        in: {
          into: id.folder,
          source,
          name: t.opt(t.str()),
          mode: t.opt(mode),
          reviewChanges: t.opt(t.bool()),
          readOnly: t.opt(t.bool({ description: "Never send changes to the provider; the default is two-way" })),
        },
        out: { mountId: id.mount, folderId: id.folder, ...runStarted },
        make: ["folder", "/into"],
        perm: "files.write",
        run: { kind: "mount_sync", stoppable: true },
        emits: ["folder.mounted", "mount.synced", "mount.failed", "mount.conflict", "mount.file_sent"],
        audit: "always",
        tool: "files",
        cli: "vyre mounts add",
        errors: ["provider.auth_failed", "provider.unavailable", "validation.duplicate"],
      },
    ),
    write("mounts.update", "Change mount options: server copy or live only, Review changes, read-only pull", {
      gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
      in: {
        mountId: id.mount,
        mode: t.opt(mode),
        reviewChanges: t.opt(t.bool()),
        pullOnly: t.opt(t.bool()),
        name: t.opt(t.str()),
      },
      out: { mount: mountRow },
      // the handler decides: managing the folder changes any option; the person who connected the folder may also make their own mount Read only (or two-way again), and nothing else
      perm: null,
      emits: ["mount.updated"],
      tool: "files",
    }),
    write(
      "mounts.resolve",
      "Settle a file changed both sides: keep both or use theirs; deleted there: keep here or discard",
      {
        in: { fileId: id.file, choice: t.enm("keep_both", "use_theirs", "keep_here", "discard") },
        out: { resolved: t.bool(), copyName: t.opt(t.str()) },
        on: ["file", "/fileId"],
        perm: "files.write",
        level: "edit",
        audit: "always",
        emits: ["file.version_added", "mount.synced", "mount.failed", "mount.file_sent"],
        tool: "files",
        offline: "online",
        errors: ["provider.auth_failed", "provider.unavailable", "validation.precondition_failed"],
      },
    ),
    write("mounts.remove", "Remove a mount; keep the files as a plain folder or delete the copy", {
      in: { mountId: id.mount, keepCopy: t.opt(t.bool()) },
      out: { removed: t.bool() },
      perm: "files.write",
      level: "manage",
      audit: "always",
      gate: { act: "delete", when: "actor.kind != 'person'" },
      emits: ["mount.removed"],
      tool: "files",
      cli: "vyre mounts remove",
    }),
    write("mounts.sync_now", "Sync a mount now (a Run); the provider change feed and the folder both move", {
      in: { mountId: id.mount, auto: t.opt(t.bool()) },
      out: runStarted,
      perm: null,
      run: { kind: "mount_sync", stoppable: true },
      idem: "key",
      emits: [
        "mount.synced",
        "mount.failed",
        "mount.conflict",
        "mount.file_sent",
        "file.version_added",
        "file.conflict_kept",
      ],
      tool: "files",
      offline: "online",
      cli: "vyre mounts sync",
    }),
    write(
      "mounts.company_drive",
      "Bring the person's own Drive or OneDrive into their Personal folder",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        in: {},
        out: { mounted: t.arr(id.mount) },
        emits: ["folder.mounted", "mount.synced", "mount.failed", "mount.conflict", "mount.file_sent"],
      },
    ),
    write(
      "mounts.account_pause",
      "The connector stops or restarts everything that syncs as one address; the folders stay",
      {
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        in: { account: t.str(), paused: t.bool() },
        out: { changed: t.int() },
        perm: "connectors.manage",
        emits: ["mount.paused", "mount.resumed"],
        audit: "always",
      },
    ),
    write("mounts.pause", "Pause syncing of a mount", {
      in: { mountId: id.mount },
      out: { ok: t.bool() },
      perm: "files.write",
      level: "manage",
      emits: ["mount.paused"],
      tool: "files",
    }),
    write("mounts.resume", "Resume a paused mount", {
      in: { mountId: id.mount },
      out: { ok: t.bool() },
      perm: "files.write",
      level: "manage",
      emits: ["mount.resumed"],
      tool: "files",
    }),
    write(
      "mounts.local_report",
      "A device reports changes in a mounted local folder and uploads their blobs (system)",
      {
        in: {
          mountId: id.mount,
          deviceId: id.device,
          changes: t.arr(
            t.obj({
              path: t.str(),
              op: t.enm("add", "modify", "delete", "rename"),
              blobId: t.opt(id.blob),
              mtime: t.ts(),
              from: t.opt(t.str()),
            }),
          ),
        },
        out: { applied: t.int(), conflicts: t.int() },
        level: "use",
        idem: "key",
        emits: ["file.version_added", "file.conflict_kept", "mount.synced", "mount.failed"],
        offline: "online",
      },
    ),
    // ---- mounted files at their provider (live folders L3): where they open, and editing them in place through the provider's own API
    read(
      "mounts.file_link",
      "Where a mounted file opens at its provider, and how an agent can edit it",
      {
        in: { fileId: id.file },
        out: { link: t.opt(fileLink), reason: t.opt(t.str()) },
        on: ["file", "/fileId"],
        tool: "files",
        deferred: true,
      },
    ),
    outward(
      "mounts.doc_replace_text",
      "Replace text in a mounted Google Doc itself",
      {
        in: { fileId: id.file, find: t.str({ minLength: 1 }), replace: t.str(), matchCase: t.opt(t.bool()) },
        out: { replaced: t.int({ minimum: 0 }) },
        on: ["file", "/fileId"],
        level: "edit",
        gate: "post",
        audit: "always",
        tool: "files",
        deferred: true,
        errors: ["validation.unsupported", "validation.precondition_failed", "provider.auth_failed"],
      },
    ),
    outward(
      "mounts.doc_insert_text",
      "Insert text into a mounted Google Doc; refused if it changed meanwhile",
      {
        in: {
          fileId: id.file,
          text: t.str({ minLength: 1 }),
          where: t.opt(t.enm("after", "before", "start", "end")),
          anchor: t.opt(t.str({ minLength: 1 })),
          matchCase: t.opt(t.bool()),
        },
        out: { inserted: t.bool() },
        on: ["file", "/fileId"],
        level: "edit",
        gate: "post",
        audit: "always",
        tool: "files",
        deferred: true,
        errors: [
          "validation.unsupported",
          "validation.precondition_failed",
          "validation.not_found",
          "validation.version_conflict",
          "provider.auth_failed",
        ],
      },
    ),
    read(
      "mounts.sheet_read",
      "Read cells of a mounted Google Sheet or Excel workbook",
      {
        in: {
          fileId: id.file,
          sheet: t.opt(t.str({ description: "Worksheet name; needed for Excel" })),
          range: t.str({ examples: ["A1:D20"] }),
        },
        out: { values: t.arr(t.arr(t.json())) },
        on: ["file", "/fileId"],
        tool: "files",
        deferred: true,
        errors: ["validation.unsupported", "validation.precondition_failed", "provider.auth_failed"],
      },
    ),
    read(
      "mounts.sheet_tabs",
      "List a mounted Google Sheet's tabs and sizes",
      {
        in: { fileId: id.file },
        out: {
          tabs: t.arr(
            t.obj({ title: t.str(), rows: t.opt(t.int({ minimum: 0 })), columns: t.opt(t.int({ minimum: 0 })) }),
          ),
        },
        on: ["file", "/fileId"],
        tool: "files",
        deferred: true,
        errors: ["validation.unsupported", "validation.precondition_failed", "provider.auth_failed"],
      },
    ),
    outward(
      "mounts.sheet_write",
      "Write cells of a mounted Google Sheet or Excel workbook in the provider file itself",
      {
        in: {
          fileId: id.file,
          sheet: t.opt(t.str()),
          range: t.str({ examples: ["B2"] }),
          values: t.arr(t.arr(t.json()), { minItems: 1 }),
        },
        out: { updatedCells: t.int({ minimum: 0 }) },
        on: ["file", "/fileId"],
        level: "edit",
        gate: "post",
        audit: "always",
        tool: "files",
        deferred: true,
        errors: ["validation.unsupported", "validation.precondition_failed", "provider.auth_failed"],
      },
    ),
    outward("mounts.sheet_append", "Add rows under the last used row of a mounted Google Sheet or Excel worksheet", {
      in: { fileId: id.file, sheet: t.opt(t.str()), values: t.arr(t.arr(t.json()), { minItems: 1 }) },
      out: { updatedRows: t.int({ minimum: 0 }) },
      on: ["file", "/fileId"],
      level: "edit",
      gate: "post",
      audit: "always",
      tool: "files",
      deferred: true,
      errors: ["validation.unsupported", "validation.precondition_failed", "provider.auth_failed"],
    }),
    write(
      "mounts.open",
      "Open a mounted file, fetching it only if the copy is out of date",
      {
        in: { fileId: id.file },
        out: {
          mounted: t.bool(),
          fetched: t.bool(),
          offline: t.opt(t.bool()),
          changesetId: t.opt(id.changeset),
          source: t.opt(fileSource),
        },
        on: ["file", "/fileId"],
        perm: null,
        level: "view",
        emits: ["file.version_added"],
        tool: "files",
        offline: "online",
      },
    ),
    read(
      "mounts.history",
      "A file's revisions at the provider, newest first, with who saved each",
      {
        in: { fileId: id.file },
        out: { revisions: t.arr(revision) },
        on: ["file", "/fileId"],
        tool: "files",
        label: "check",
        errors: ["provider.auth_failed", "provider.unavailable"],
      },
    ),
    write("mounts.restore", "Put an earlier revision of a file back as the newest; it goes out like any edit", {
      in: { fileId: id.file, revisionId: t.str() },
      out: { restored: t.bool(), changesetId: t.opt(id.changeset) },
      on: ["file", "/fileId"],
      perm: "files.write",
      level: "edit",
      audit: "always",
      emits: ["file.version_added", "mount.synced", "mount.failed", "mount.file_sent", "mount.conflict"],
      tool: "files",
      offline: "online",
      errors: ["provider.auth_failed", "provider.unavailable"],
    }),
    read(
      "mounts.editors",
      "Who last edited each mounted file",
      {
        in: { fileIds: t.arr(id.file, { maxItems: 200 }) },
        out: {
          editors: t.arr(
            t.obj({
              fileId: id.file,
              provider: t.str(),
              name: t.opt(t.str()),
              email: t.opt(t.str()),
              at: t.opt(t.ts()),
            }),
          ),
        },
        tool: "files",
        label: "check",
      },
    ),
    write(
      "mounts.nudge",
      "System: a provider notice or an open mount asks for a sync",
      {
        in: {
          source: t.enm("google", "microsoft", "dropbox", "client"),
          channelId: t.opt(t.str()),
          subscriptionId: t.opt(t.str()),
          replacedBy: t.opt(t.str()),
          mountId: t.opt(id.mount),
        },
        out: { mounts: t.int({ minimum: 0 }), passes: t.int({ minimum: 0 }) },
        perm: null,
        level: "use",
        emits: ["mount.synced", "mount.failed", "mount.conflict", "mount.file_sent"],
        tool: "files",
        offline: "online",
      },
    ),
    read("mounts.lag", "Worst mount lag in seconds and the mounts that are failing", {
      out: {
        state: t.enm("healthy", "degraded", "down"),
        detail: t.opt(t.str()),
        latencyMs: t.opt(t.int()),
        worstLagSeconds: t.int({ minimum: 0 }),
        failing: t.arr(id.mount),
      },
    }),
  ],
  settings: [
    setting(
      "mounts.public_address",
      "space",
      "files",
      "The address providers send change notices to; empty means mounts are polled",
      t.str(),
      "",
    ),
  ],
  health: [
    health(
      "mounts.lag",
      "Mount lag",
      "mounts.lag",
      "Reconnect the Google or Microsoft account, or turn on the computer that holds the local folder.",
      { pauses: ["sync"] },
    ),
  ],
  screens: [
    screen("files.mount-sheet", "files", "ui:MountSheet", {
      slot: "sheet",
      q: {
        items: [
          "mounts.browse",
          { kind: "/draft/kind", connectionId: "/draft/connectionId", parent: "/state/parent", q: "/draft/q" },
          false,
        ],
      },
      a: {
        add: [
          "mounts.add",
          {
            into: "/state/into",
            source: "/draft/source",
            name: "/draft/name",
            mode: "/draft/mode",
            reviewChanges: "/draft/reviewChanges",
          },
        ],
      },
      needs: ["files.write"],
      primary: "Mount",
    }),
    screen("files.sync-line", "files", "ui:SyncLine", {
      slot: "side",
      q: { mount: ["mounts.get", { mountId: "/state/mountId" }] },
      a: {
        syncNow: ["mounts.sync_now", { mountId: "/state/mountId" }],
        pause: ["mounts.pause", { mountId: "/state/mountId" }],
        resume: ["mounts.resume", { mountId: "/state/mountId" }],
        update: [
          "mounts.update",
          { mountId: "/state/mountId", mode: "/draft/mode", reviewChanges: "/draft/reviewChanges" },
        ],
        remove: ["mounts.remove", { mountId: "/state/mountId", keepCopy: "/draft/keepCopy" }, "Remove this mount?"],
      },
    }),
  ],
});
