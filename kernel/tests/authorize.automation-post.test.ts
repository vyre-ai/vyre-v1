// A company Automation posts in the channel its step names. The same grant must not let it read there.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";

const SVC = "svc_flow";
function world(source?: string): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_boss", kind: "person", status: "active", name: "Boss" });
  s.putPrincipal({ id: SVC, kind: "svc", owner: "usr_boss", status: "active", name: SVC });
  const put = (id: string, type: string, parent_id: string | null): void =>
    s.putResource({ id, type, parent_id, label: 0, owner_id: "usr_boss", holds: 0 });
  put("spc", "space", null);
  put("chn_1", "channel", "spc");
  put("thr_1", "thread", "chn_1");
  put("chn_2", "channel", "spc");
  put("thr_2", "thread", "chn_2");
  s.putGrant({ id: "g_1", subject_kind: "actor", subject_id: SVC, resource_type: "channel", resource_id: "chn_1", level: "use", ...(source ? { source } : {}) });
  return s;
}
const may = (s: AccessSnapshot, cap: string | undefined, level: "view" | "use" | "edit", type: string, id: string): boolean =>
  authorize(s, { principal: SVC, action: { perm: null, level }, resource: { type, id }, now: 1_000, ...(cap ? { cap } : {}) }).effect === "allow";

test("an Automation posts in its channel and finds its main chat, and reads nothing there", () => {
  const s = world("automation:aut_flow");
  assert.equal(may(s, "chat.post", "use", "thread", "thr_1"), true);
  assert.equal(may(s, "channels.get", "view", "channel", "chn_1"), true);
  for (const cap of ["chat.messages.list", "threads.get", "chat.search", "chat.react", undefined])
    assert.equal(may(s, cap, "view", "thread", "thr_1"), false, String(cap));
  assert.equal(may(s, undefined, "view", "channel", "chn_1"), false);
  assert.equal(may(s, "chat.post", "edit", "thread", "thr_1"), false, "use, never more");
  assert.equal(may(s, "chat.post", "use", "thread", "thr_2"), false, "no other channel");
});

test("what a person shares with it by hand still reads", () => {
  assert.equal(may(world(), "chat.messages.list", "view", "thread", "thr_1"), true);
});
