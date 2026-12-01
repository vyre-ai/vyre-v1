// Live folders (rc.8): the words each mount's row says, the order of the list, and the buttons of the view.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { LiveFolders } from "./LiveFolders.tsx";
import { liveRow, needsReconnect, orderRows, readShares, skippedWords, summaryLine, whoWords } from "./model.ts";
import type { MountRow, Share } from "./model.ts";

installDom();

const NOW = 1_760_000_000_000;
const m = (o: Partial<MountRow>): MountRow =>
  ({
    mountId: "mnt_1",
    folderId: "fld_1",
    kind: "google_drive",
    provider: "Google Drive",
    name: "Sales",
    state: "idle",
    mode: "server_copy",
    reviewChanges: true,
    pendingChanges: 0,
    conflicts: 0,
    lastSyncAt: NOW - 10_000,
    ...o,
  }) as MountRow;
const share = (kind: string, id: string): Share =>
  ({
    grant: {
      id: `g_${id}`,
      subject: { kind, id },
      resource: { type: "folder", id: "fld_1" },
      level: "view",
      conditions: {},
      by: "usr_me",
      createdAt: 1,
    },
    through: "direct",
  }) as Share;

test("a mount that synced seconds ago is Live; an older one says when; lag, waiting changes and conflicts are listed", () => {
  assert.equal(liveRow(m({}), null, NOW).state, "Live");
  assert.equal(liveRow(m({ lastSyncAt: NOW - 5 * 60_000 }), null, NOW).state, "Synced 5 min ago");
  assert.equal(liveRow(m({ lastSyncAt: undefined }), null, NOW).state, "Not synced yet");
  assert.equal(
    liveRow(m({ kind: "local", provider: "Local folder" }), null, NOW).state,
    "Synced 10 s ago",
    "a folder on a computer is never called live",
  );
  const busy = liveRow(m({ lagSeconds: 45, pendingChanges: 2, conflicts: 1 }), null, NOW);
  assert.equal(busy.detail, "45 s behind · 2 changes waiting · 1 conflict");
  assert.equal(busy.state, "Synced 10 s ago", "behind is not live");
  assert.equal(busy.tone, "warn");
});

test("a failing mount needs attention and offers Reconnect only when the sign-in is the cause", () => {
  const auth = liveRow(m({ state: "failing", error: "Sign in to Google again" }), null, NOW);
  assert.deepEqual([auth.state, auth.tone, auth.actions[0]], ["Needs attention", "bad", "reconnect"]);
  const other = liveRow(m({ state: "failing", error: "Google is not answering" }), null, NOW);
  assert.equal(other.actions[0], "sync");
  assert.equal(needsReconnect({ state: "idle", error: "sign in" }), false);
  assert.deepEqual(liveRow(m({ state: "paused" }), null, NOW).actions, ["resume", "open"]);
});

test("who can see it, the order (needs attention first) and the summary line", () => {
  assert.equal(whoWords(null), "");
  assert.equal(whoWords([]), "Only you");
  assert.equal(whoWords([share("person", "a"), share("agent", "b")]), "You and 1 person");
  assert.equal(whoWords([share("person", "a"), share("person", "b")]), "You and 2 people");
  assert.equal(whoWords([share("group", "g")]), "Shared with a group");
  const rows = [
    liveRow(m({ name: "B" }), null, NOW),
    liveRow(m({ mountId: "x", name: "A", state: "failing", error: "x" }), null, NOW),
    liveRow(m({ mountId: "y", name: "C", state: "paused" }), null, NOW),
  ];
  assert.deepEqual(
    orderRows(rows).map((r) => r.name),
    ["A", "C", "B"],
  );
  assert.equal(summaryLine(rows), "3 folders · 1 needs attention");
  assert.equal(summaryLine([rows[0]!]), "1 folder · all well");
});

test("the view: each row has its button, the first action runs, empty and error are designed", async () => {
  const done: string[] = [];
  const rows = [
    liveRow(m({ state: "failing", error: "Sign in to Google again" }), [share("person", "a")], NOW),
    liveRow(m({ mountId: "mnt_2", name: "Docs", kind: "onedrive", provider: "OneDrive" }), null, NOW),
  ];
  const root = await mount(
    createRoot,
    <LiveFolders
      rows={rows}
      busy={new Set()}
      said={null}
      onAction={(r, a) => done.push(`${r.mountId}:${a}`)}
      onConnect={() => done.push("connect")}
      onRetry={() => done.push("retry")}
    />,
  );
  assert.match(textOf(find(root, "live-state-mnt_1")), /Needs attention/);
  assert.match(textOf(find(root, "live-act-mnt_1")), /Reconnect/);
  assert.match(textOf(find(root, "live-act-mnt_2")), /Sync now/);
  await press(find(root, "live-act-mnt_1"));
  await press(find(root, "live-connect"));
  assert.deepEqual(done, ["mnt_1:reconnect", "connect"]);
  const empty = await mount(
    createRoot,
    <LiveFolders
      rows={[]}
      busy={new Set()}
      said={null}
      onAction={() => undefined}
      onConnect={() => done.push("c2")}
      onRetry={() => undefined}
    />,
  );
  assert.match(textOf(find(empty, "live-empty")), /No folders yet/);
  await press(find(empty, "live-connect"));
  const err = await mount(
    createRoot,
    <LiveFolders
      rows="error"
      busy={new Set()}
      said={null}
      onAction={() => undefined}
      onConnect={() => undefined}
      onRetry={() => done.push("retry")}
    />,
  );
  await press(find(err, "live-retry"));
  await flush();
  assert.deepEqual(done.slice(2), ["c2", "retry"]);
});

test("items a pass could not bring in are a quiet line, never a failing mount; the line opens the list with a reason for each", async () => {
  const skipped = [
    { name: "Q3/Q4 plan.pdf", reason: "Files would not accept this item." },
    { name: "Old scan.tif", reason: "It is too large to bring in." },
  ];
  const row = liveRow(m({ skippedCount: 2, skipped }), null, NOW);
  assert.equal(row.tone, "ok", "not red");
  assert.equal(row.state, "Live");
  assert.equal(row.skipped.length, 2);
  assert.equal(skippedWords(1), "1 item could not be shown");
  assert.equal(liveRow(m({}), null, NOW).skipped.length, 0);
  const root = await mount(
    createRoot,
    <LiveFolders
      rows={[row]}
      busy={new Set()}
      said={null}
      onAction={() => undefined}
      onConnect={() => undefined}
      onRetry={() => undefined}
    />,
  );
  assert.match(textOf(find(root, "live-skipped-mnt_1")), /2 items could not be shown/);
  assert.equal(find(root, "live-skipped-item-mnt_1-0"), null, "closed at first");
  await press(find(root, "live-skipped-mnt_1"));
  assert.match(textOf(find(root, "live-skipped-item-mnt_1-0")), /Q3\/Q4 plan\.pdf: Files would not accept this item\./);
  assert.match(textOf(find(root, "live-skipped-item-mnt_1-1")), /too large/);
});

test("a failing mount's sentence names who can fix it: the admin-only Google messages are not shown to a member as instructions", () => {
  const admin = liveRow(
    m({
      state: "failing",
      error:
        "Google has not allowed this client yet. Check you pasted the numeric client ID, not an email address, and the scopes. It can take up to 24 hours, usually minutes.",
    }),
    null,
    NOW,
  );
  assert.match(admin.detail, /An admin finishes this under Connections in Settings/);
  assert.doesNotMatch(admin.detail, /numeric client ID/);
  assert.match(
    liveRow(
      m({ state: "failing", error: "Google has no Workspace user a@b.test. Type the address of a real user." }),
      null,
      NOW,
    ).detail,
    /An admin sets the address/,
  );
  assert.equal(liveRow(m({ state: "failing", error: "Drive is down." }), null, NOW).detail, "Drive is down.");
});

test("a cloud folder says whether it is two-way or read only, offers the other, and a folder made before write-back says it stays read only until two-way is turned on", () => {
  const two = liveRow(m({ readOnly: false }), null, NOW);
  assert.deepEqual(two.actions.slice(-1), ["read_only"]);
  assert.doesNotMatch(two.detail, /Read only/);
  const old = liveRow(m({ readOnly: true, twoWayOffer: true }), null, NOW);
  assert.match(old.detail, /Read only\. Turn on two-way to send your changes to Google Drive/);
  assert.deepEqual(old.actions.slice(-1), ["two_way"]);
  const chosen = liveRow(m({ readOnly: true }), null, NOW);
  assert.match(chosen.detail, /^Read only$/);
  assert.deepEqual(liveRow(m({ kind: "local", readOnly: false }), null, NOW).actions.includes("read_only"), false);
  assert.match(liveRow(m({ scanned: 12_400 }), null, NOW).detail, /Reading it: 12,400 items so far/);
});

test("a mounted folder whose shares this person may not read is asked about once, not on every read", async () => {
  const asked: string[] = [];
  const call = async (_cap: string, input: unknown): Promise<unknown> => {
    const id = (input as { resource: { id: string } }).resource.id;
    asked.push(id);
    if (id === "fld_theirs")
      throw Object.assign(new Error("listing shares needs view on this"), { code: "permission.no_grant" });
    if (id === "fld_down") throw Object.assign(new Error("offline"), { code: "gateway.bad_answer" });
    return { shares: [share("person", "usr_a")] };
  };
  const list = [{ folderId: "fld_mine" }, { folderId: "fld_theirs" }, { folderId: "fld_down" }];
  const refused = new Set<string>();
  const first = await readShares(call, list, refused);
  assert.equal(first[0]?.length, 1);
  assert.equal(first[1], null);
  assert.equal(first[2], null, "a failure that is not a refusal is also unknown");
  const second = await readShares(call, list, refused);
  assert.equal(second[1], null);
  assert.deepEqual(
    asked,
    ["fld_mine", "fld_theirs", "fld_down", "fld_mine", "fld_down"],
    "the refused folder is not asked again; one that merely failed is",
  );
  assert.deepEqual([...refused], ["fld_theirs"]);
});
