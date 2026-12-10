// The item's own link and the call input the Share sheet builds: an artifact has its address on the Space, every other kind its vyre:// deep link, never the page the person is on.
import test from "node:test";
import assert from "node:assert/strict";
import {
  callbackOrigin,
  copyItemLink,
  itemLink,
  linkOrigin,
  messageLink,
  reachedLink,
  setLinkOrigin,
  shareRows,
  withNotify,
} from "./rows.ts";
import { targetOfOpen } from "../shell/reach/open-link.ts";
import { notices } from "../shell/noticeslot/model.ts";
import { resolveSpaceLink } from "../shell/reach/space-link.ts";

test("an artifact links to its own address on the Space; every other kind to the Space's /open link, never vyre://", () => {
  const o = "https://northwind.vyre.run";
  assert.equal(itemLink("site", "sit_ab12", o), `${o}/a/sit_ab12`);
  assert.equal(itemLink("note", "not_1", o), `${o}/open/note/not_1`);
  assert.equal(itemLink("agent", "agt_dex", o), `${o}/open/agent/agt_dex`);
  assert.equal(itemLink("folder", "fld_1", o), `${o}/open/folder/fld_1`);
  assert.equal(itemLink("record_type", "deal", o), `${o}/open/record_type/deal`);
  assert.equal(itemLink("vault_item", "vit_1", o), `${o}/open/vault/vit_1`);
  assert.equal(itemLink("automation", "aut_1", o), `${o}/open/automation/aut_1`);
  for (const t of ["note", "agent", "folder", "record", "project"])
    assert.ok(!itemLink(t, "x", o).startsWith("vyre://"), t);
});

test("withNotify adds notify only when the person asked to tell them, with the message", () => {
  const base = { resource: { type: "agent", id: "agt_dex" } };
  assert.deepEqual(withNotify(base), base);
  assert.deepEqual(withNotify(base, { notify: false }), base);
  assert.deepEqual(withNotify(base, { notify: true }), { ...base, notify: {} });
  assert.deepEqual(withNotify(base, { notify: true, message: "Take a look" }), {
    ...base,
    notify: { message: "Take a look" },
  });
});

// 13 Nov 2026: the Share sheet's Copy link copied tauri://localhost/a/<id> from the desktop app (the link was made from the page's origin), which opens nowhere.
test("a link is made from the Space's own address, never from the page the app runs in (tauri:// on desktop), and a Space with no public address gives words, not a dead link", () => {
  const g = globalThis as Record<string, unknown>;
  const had = {
    location: Object.getOwnPropertyDescriptor(g, "location"),
    navigator: Object.getOwnPropertyDescriptor(g, "navigator"),
  };
  const put = (k: string, v: unknown): void =>
    void Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  const copied: string[] = [];
  put("location", { origin: "tauri://localhost" });
  put("navigator", { clipboard: { writeText: async (t: string) => void copied.push(t) } });
  try {
    setLinkOrigin("https://northwind.vyre.run");
    assert.equal(itemLink("site", "sit_ab12"), "https://northwind.vyre.run/a/sit_ab12");
    assert.equal(itemLink("note", "not_1"), "https://northwind.vyre.run/open/note/not_1");
    assert.equal(messageLink("thr_1", "msg_1"), "https://northwind.vyre.run/open/message/thr_1/msg_1");
    copyItemLink("site", "sit_ab12");
    assert.deepEqual(copied, ["https://northwind.vyre.run/a/sit_ab12"], "what lands on the clipboard on desktop");
    // Windows desktop
    put("location", { origin: "http://tauri.localhost" });
    assert.equal(itemLink("site", "sit_ab12"), "https://northwind.vyre.run/a/sit_ab12");
    // a web app opened at the Space itself
    setLinkOrigin(null);
    put("location", { origin: "https://team.example.com" });
    assert.equal(itemLink("site", "sit_ab12"), "https://team.example.com/a/sit_ab12");
    // a Space with no public address (decision, 14 Nov): the WEB page at a local or network address copies its own origin (it opens for that person); the DESKTOP app copies the in-app form, which opens in Vyre on
    // this computer only, and says so; a link meant for OTHER people (the Share sheet) on desktop is never that form: words
    for (const local of ["http://127.0.0.1:8420", "http://localhost:8420"]) {
      setLinkOrigin(local);
      put("location", { origin: local });
      assert.equal(linkOrigin(), "", local);
      assert.equal(itemLink("site", "sit_ab12"), `${local}/a/sit_ab12`, `web at ${local}`);
    }
    // a Space on a network address (not loopback) is an address like any other: its link opens for people on that network
    setLinkOrigin("http://192.168.1.5:8420");
    put("location", { origin: "tauri://localhost" });
    assert.equal(itemLink("site", "sit_ab12"), "http://192.168.1.5:8420/a/sit_ab12");
    setLinkOrigin("http://127.0.0.1:8420");
    const inApp = `vyre://open?address=${encodeURIComponent("http://127.0.0.1:8420")}&kind=note&id=not_1`;
    assert.equal(itemLink("note", "not_1"), inApp);
    copied.length = 0;
    copyItemLink("note", "not_1");
    assert.deepEqual(copied, [inApp], "a personal copy on desktop: the in-app form");
    // an artifact's in-app form is one the resolver opens (the artifact case in shell/reach/open-link.ts, read by space-link.ts), so the maker writes it:
    // a link the app makes is a link the app opens, and the words still say where it opens
    const inAppArtifact = `vyre://open?address=${encodeURIComponent("http://127.0.0.1:8420")}&kind=artifact&id=sit_ab12`;
    assert.equal(itemLink("site", "sit_ab12"), inAppArtifact);
    assert.notEqual(
      resolveSpaceLink(inAppArtifact, ["http://127.0.0.1:8420"]),
      null,
      "pasted into the new tab or the command bar, the artifact's in-app link opens the artifact",
    );
    copied.length = 0;
    copyItemLink("site", "sit_ab12");
    assert.deepEqual(copied, [inAppArtifact]);
    assert.match(JSON.stringify(notices.getSnapshot()), /opens in Vyre on this computer only/);
    copied.length = 0;
    copyItemLink("note", "not_1", true);
    assert.deepEqual(copied, [], "a link for other people: nothing dead is copied");
    assert.match(JSON.stringify(notices.getSnapshot()), /no public address yet, so there is no link to give/);
    // no address at all
    setLinkOrigin(null);
    assert.equal(itemLink("site", "sit_ab12"), "");
  } finally {
    setLinkOrigin(null);
    for (const k of ["location", "navigator"] as const) {
      if (had[k]) Object.defineProperty(g, k, had[k]!);
      else delete g[k];
    }
  }
});

test("a sign-in comes back to exactly what rc.26 sent on the web (the page's origin), and to the Space's own address in the desktop app", () => {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, "location");
  const put = (v: unknown): void =>
    void Object.defineProperty(g, "location", { value: v, configurable: true, writable: true });
  const rc26 = (): string => (g["location"] as { origin: string }).origin; // what rc.26 sent: the page's origin
  try {
    // web, by shape: served at the Space's own address; at the phone name with the Space known by another address; at a local address; with the session pointing elsewhere (?space=)
    for (const [page, space] of [
      ["https://northwind.vyre.run", "https://northwind.vyre.run"],
      ["https://harbor.vyre.run", "https://team.example.com"],
      ["http://127.0.0.1:8420", "http://127.0.0.1:8420"],
      ["http://192.168.1.5:8420", "http://192.168.1.5:8420"],
      ["https://app.example.com", "https://space.other.example"],
    ] as const) {
      put({ origin: page });
      setLinkOrigin(space);
      assert.equal(callbackOrigin(), rc26(), `web at ${page} with the Space at ${space}`);
    }
    // desktop
    setLinkOrigin("https://northwind.vyre.run");
    put({ origin: "tauri://localhost" });
    assert.equal(callbackOrigin(), "https://northwind.vyre.run");
    put({ origin: "http://tauri.localhost" });
    assert.equal(callbackOrigin(), "https://northwind.vyre.run");
    setLinkOrigin("http://127.0.0.1:8420");
    assert.equal(
      callbackOrigin(),
      "",
      "desktop on a Space with no public address: nothing can come back (rc.26 sent tauri://localhost, which never worked)",
    );
    put({ origin: "tauri://localhost" });
    assert.equal(callbackOrigin(), "");
  } finally {
    setLinkOrigin(null);
    if (had) Object.defineProperty(g, "location", had);
    else delete g.location;
  }
});

test("round trip: every kind the maker can write in the in-app form is one the app's resolver opens; a kind it cannot open gives no link", () => {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, "location");
  Object.defineProperty(g, "location", { value: { origin: "tauri://localhost" }, configurable: true, writable: true });
  try {
    setLinkOrigin("http://127.0.0.1:8420");
    const types = [
      "site",
      "note",
      "agent",
      "folder",
      "file",
      "record",
      "project",
      "person",
      "chat",
      "automation",
      "record_type",
      "vault_item",
      "vault_folder",
      "task",
      "goal",
      "channel",
      "thread",
      "run",
      "skill",
      "computer",
      "unknown_kind",
    ];
    for (const type of types) {
      const link = itemLink(type, "x_1");
      if (link === "") continue; // no link is truthful; a link that opens nothing is the fault
      const u = new URL(link);
      assert.equal(u.protocol, "vyre:", type);
      const kind = u.searchParams.get("kind")!;
      assert.notEqual(targetOfOpen({ kind, id: u.searchParams.get("id")! }), null, `${type} -> ${link} opens nothing`);
    }
    assert.notEqual(itemLink("note", "x_1"), "", "a kind that opens does get its link");
  } finally {
    setLinkOrigin(null);
    if (had) Object.defineProperty(g, "location", had);
    else delete g.location;
  }
});

test("shareRows marks the rows whose grant source says an agent made the thing, for both spellings of that source", () => {
  const grant = (id: string, source?: string) => ({
    grant: {
      id: `g_${id}`,
      subject: { kind: "agent", id },
      resource: { type: "file", id: "fil_1" },
      level: "edit",
      conditions: {},
      by: "usr_a",
      createdAt: 0,
      ...(source ? { source } : {}),
    },
    through: "direct",
  });
  const out = { shares: [grant("agt_a", "made_by"), grant("agt_b", "made-by:agt_b"), grant("agt_c")] } as never;
  const rows = shareRows(out, (id) => id, "fil_1");
  assert.deepEqual(
    rows.map((r) => r.madeBy === true),
    [true, true, false],
  );
});

test("a person signed in at the Space's second address is handed invites and share links on that address", () => {
  const first = "https://meier.vyre.run";
  const second = "https://vyre.meierfirm.com";
  try {
    setLinkOrigin(second);
    // share links are made from the address the session is open on
    assert.equal(itemLink("task", "tsk_1"), `${second}/open/task/tsk_1`);
    assert.equal(itemLink("site", "sit_1"), `${second}/a/sit_1`);
    // an invite the server wrote from its first address moves to the address the person is on, from the desktop app (page tauri://localhost) and from the web alike
    const plain = `${first}/join/CODE1#fp=ab12`;
    assert.equal(reachedLink(plain, "tauri://localhost"), `${second}/join/CODE1#fp=ab12`);
    assert.equal(reachedLink(plain, second), `${second}/join/CODE1#fp=ab12`);
    // the relay's form (the relay key rides in the fragment) goes back to the plain form on a direct address, where there is no relay shell to pin it
    assert.equal(
      reachedLink(`${first}/join#c=CODE2&k=${"A".repeat(43)}&fp=cd34`, "tauri://localhost"),
      `${second}/join/CODE2#fp=cd34`,
    );
    assert.equal(
      reachedLink(`${first}/join#m=request&c=CODE3&k=${"B".repeat(43)}&fp=ef56`, "tauri://localhost"),
      `${second}/join/request/CODE3#fp=ef56`,
    );
    // only an invite or join link is rewritten
    assert.equal(reachedLink(`${first}/open/task/tsk_1`, "tauri://localhost"), `${first}/open/task/tsk_1`);
    // a link already on this address stays as it is
    assert.equal(reachedLink(`${second}/join/CODE4#fp=ab12`, "tauri://localhost"), `${second}/join/CODE4#fp=ab12`);
    // signed in at the first (relay) address, nothing changes: the relay form keeps its key
    setLinkOrigin(first);
    const relayForm = `${first}/join#c=CODE5&k=${"C".repeat(43)}&fp=aa11`;
    assert.equal(reachedLink(relayForm, "tauri://localhost"), relayForm);
    // a Space on this computer or a plain-http address is never given an invite on another host
    setLinkOrigin("http://127.0.0.1:8420");
    assert.equal(reachedLink(plain, "tauri://localhost"), plain);
  } finally {
    setLinkOrigin(null);
  }
});
