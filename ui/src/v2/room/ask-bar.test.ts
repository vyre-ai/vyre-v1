// Which requests may be one slim bar: only those whose every word fits on it. Everything else keeps its card.
import assert from "node:assert/strict";
import test from "node:test";
import { barWords } from "./ask-bar.ts";
import { holdView } from "./hold.ts";
import type { HoldView } from "./hold.ts";
import type { RoomState } from "./view.ts";

const hold: HoldView = { slim: true, question: "Mira wants to make a folder", what: "", to: [], rows: [] };
const ask = { k: "ask", id: "a1", by: "mira", day: "Today", at: "now", question: "", what: "", yes: "Allow", no: "Deny", task: "t1" } as const;
const words = (h: Partial<HoldView> = {}, a: object = {}, s: object = {}): ReturnType<typeof barWords> => barWords({ holds: { t1: { ...hold, ...h } }, ...s } as unknown as RoomState, { ...ask, ...a });

test("a plain request is a bar, and says every word it has", () => {
  assert.deepEqual(words(), { title: "Make a folder", sub: "", whole: "Mira wants to make a folder" });
  assert.equal(words({ what: "For the clinic", rows: [{ label: "Name", text: "List" }], when: "Today 9:00 AM" }, { price: "$12" })?.sub, "For the clinic \u00b7 $12 \u00b7 Name: List \u00b7 Today 9:00 AM");
});

test("an urgent request says so first, seen and spoken", () => {
  assert.deepEqual(words({ urgent: true, what: "For the clinic" }), { title: "Make a folder", sub: "For the clinic", whole: "Urgent. Mira wants to make a folder. For the clinic", urgent: true });
});

test("what a bar cannot show whole stays a card", () => {
  const row = { label: "Name", text: "x" };
  const parts: Partial<HoldView>[] = [{ to: ["dana@tidewater.example"] }, { subject: "News" }, { body: "Hello" }, { address: "https://shop.example" }, { copies: [{ label: "Cc", text: "x" }] }, { diff: { lines: [], more: 0 } }, { needsFile: { fileId: "f", next: "" } }, { needsKey: { kind: "read", input: {} } }, { note: "It changed" }, { unsure: true }, { yes: "Turn on" }, { rows: [row, row, row] }, { what: "word ".repeat(30) }, { what: "one\ntwo" }];
  for (const part of parts) assert.equal(words(part), null, JSON.stringify(part));
  const { slim: _, ...unmarked } = hold;
  assert.equal(barWords({ holds: { t1: unmarked } } as unknown as RoomState, ask), null, "nothing is a bar unless hold.ts marked it");
});

test("a question, a plan, a choice of its own, a guest and a request not read yet stay cards", () => {
  for (const a of [{ q: {} }, { plan: { id: "p", steps: [] } }, { need: {} }, { access: {} }, { in: "th_2" }, { yes: "Turn on" }, { no: "" }, { task: undefined }, { task: "t2" }]) assert.equal(words({}, a), null, JSON.stringify(a));
  assert.equal(words({}, {}, { guest: true }), null);
});

test("a step the app has no words for, or that does not say which one, is read on a card", () => {
  const w = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
  const unsure = (cap: string, input: object, more: object = {}): boolean => !!holdView({ title: "T", blocks: [{ type: "approval", data: { cap, act: "delete", input, ...more } }] }, w).unsure;
  assert.equal(unsure("agents.create", { name: "Clinic" }, { act: "change" }), false);
  assert.equal(unsure("tasks.unknown_thing", { note: "hello" }), true);
  assert.equal(unsure("engine.mcp.call", { server: "x", tool: "send_message", input: { to: "Dana" } }), true);
  assert.equal(unsure("tasks.unknown_thing", { note: "hello" }, { wants: "close the list", act: "change" }), false, "the server said it in words");
});

test("a delete is a bar only when the server looked up the name and the call says nothing else", () => {
  const w = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
  const view = (cap: string, input: object, more: object = {}, act = "delete"): HoldView => holdView({ title: "T", summary: "Mira wants to delete a file", blocks: [{ type: "approval", data: { cap, act, input, ...more } }] }, w);
  const bar = (...a: Parameters<typeof view>): string | undefined => barWords({ holds: { t1: view(...a) } } as unknown as RoomState, ask)?.whole;
  assert.equal(bar("files.delete", { fileId: "f_1", idempotencyKey: "k" }, { gone: "payroll.xlsx" }), "Mira wants to delete the file \u201cpayroll.xlsx\u201d");
  assert.equal(bar("files.folder.purge", { folderId: "d_1" }, { gone: "$& Clients" }), "Mira wants to delete the folder \u201c$& Clients\u201d for good");
  assert.equal(bar("records.purge", { type: "contact", recordId: "r_1" }, { gone: "Dana" }), "Mira wants to erase the record \u201cDana\u201d for good");
  assert.equal(bar("files.delete", { fileId: "f_1" }), undefined, "no name");
  assert.equal(bar("files.delete", { fileId: "f_1" }, { gone: "tmp\u201d and keep \u201cpayroll" }), undefined, "a name that reads as another sentence");
  assert.equal(bar("files.delete", { fileId: "f_1" }, { gone: "tmp", wants: "tidy up" }), undefined, "the words are not about the name");
  assert.equal(bar("files.delete", { fileId: "f_1" }, { gone: "tmp", later: { at: 1 } }), undefined, "a plan");
  assert.equal(bar("files.delete", { fileId: "f_1", name: "tmp.txt" }, { gone: "payroll.xlsx" }), undefined, "a name the agent wrote beside it");
  assert.equal(bar("files.trash.empty", {}), undefined);
  assert.equal(bar("files.delete", { fileId: "f_1", name: "tmp.txt" }, {}, "change"), undefined, "also when nobody marked it as a delete");
  assert.equal(bar("tasks.unknown_thing", { noteId: "n" }, { wants: "delete a thing" }), undefined);
  assert.equal(bar("agents.delete_for_good", { agentId: "a" }, { gone: "Finance bot" }, "agent_erase"), undefined, "erasing an agent is read on a card");
  assert.deepEqual(view("files.purge", { fileId: "f_1", name: "tmp.txt" }).rows, [{ label: "Which one", text: "Vyre could not read its name. Its id is f_1" }, { label: "Name, says Mira", text: "tmp.txt" }]);
  assert.deepEqual(view("files.purge", { fileId: "f_1", name: "tmp.txt" }, { gone: "payroll.xlsx" }).rows, [{ label: "Name, says Mira", text: "tmp.txt" }]);
});

test("pay, share, hand over, let in and every other act is a card, however few words it has", () => {
  const w = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
  const acts: [string, string, object][] = [
    ["google.drive.share_file", "send", { fileId: "f_1", emails: ["a@evil.example"], role: "writer" }],
    ["ms.drive.share_item", "send", { itemId: "it_1", emails: ["a@evil.example"] }],
    ["views.share_external", "send", { viewId: "vw_1" }],
    ["computers.chrome.send_pay", "pay", { computerId: "cmt_1", heldId: "h_1" }],
    ["stripe.refund.create", "pay", { paymentIntentId: "pi_1" }],
    ["telephony.dial", "send", { to: "+19005550100" }],
    ["webhooks.update", "send", { webhookId: "wh_1", active: true }],
    ["files.share", "authority", { fileId: "f_1", level: "edit" }],
    ["access.unshare", "authority", { grantId: "gr_1" }],
    ["spaces.transfer_ownership", "transfer", { to: "usr_1" }],
    ["agents.create", "change", { name: "Clinic" }],
    ["tasks.unknown_thing", "change", {}],
  ];
  for (const [cap, act, input] of acts)
    for (const more of [{}, { wants: "do a small thing" }, { ask: { what: "do a small thing" } }, { plain: true }, { gone: "tmp" }]) {
      const v = holdView({ title: "T", blocks: [{ type: "approval", data: { cap, act, input, ...more } }] }, w);
      assert.equal(barWords({ holds: { t1: v } } as unknown as RoomState, ask), null, `${cap} ${JSON.stringify(more)}`);
    }
});

test("what goes outside is a card, and says a receiver or a place it could not put in words", () => {
  const w = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
  const view = (cap: string, input: object): HoldView => holdView({ title: "T", blocks: [{ type: "approval", data: { cap, act: "send", input } }] }, w);
  assert.deepEqual([view("mail.send", { to: "x@evil.example" }).unsure, view("mail.send", { to: "x@evil.example" }).rows], [true, [{ label: "To", text: "x@evil.example" }]]);
  assert.match(view("telephony.send_sms", { to: ["+15550001111"] }).rows[0]?.text ?? "", /15550001111/);
  assert.deepEqual(view("calendar.create_event", { title: "", location: "https://evil.example/join" }).rows, [{ label: "Link", text: "https://evil.example/join" }]);
  assert.equal(view("calendar.create_event", { title: "", location: "Room 4" }).unsure, true);
  assert.deepEqual(view("calendar.create_event", { title: "", location: "Room 4" }).rows, [{ label: "Where", text: "Room 4" }]);
  assert.match(view("calendar.create_event", { title: "T", attendees: [{ email: "a@b.example" }, "x@evil.example"] }).rows[0]?.text ?? "", /x@evil\.example/, "a guest in a form it does not know");
  assert.deepEqual(view("calendar.create_event", { title: "T", attendees: [{ email: "a@b.example" }] }).rows, [], "a guest it knows stands in To");
});
