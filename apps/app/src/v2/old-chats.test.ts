// Where a company's Home finds the person's old chats: only the Personal Space on this computer, only in the Mac app, and only until it was said.
import test from "node:test";
import assert from "node:assert/strict";
import type { SpaceRow } from "../shell/session/known-spaces.ts";
import type { KeyValueStore } from "../shell/session/stored.ts";
import { chatsAt, inDesktopApp, keepTold } from "./old-chats.ts";

const row = (o: Record<string, unknown>) => ({ spaceId: "spc_own", name: "Personal", kind: "personal", via: "app", address: "http://127.0.0.1:4310", state: "in", ...o }) as unknown as SpaceRow;
const at = (kind = "team", space = "spc_1", me = "usr_adam") => ({ space: { id: space, kind }, me: { id: me } });
const memory = (): KeyValueStore => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as KeyValueStore;
};
const company = row({ spaceId: "spc_2", name: "Acme Legal", kind: "team" });

test("in a company, in the Mac app, it is the Personal Space on this computer", () => {
  assert.equal(chatsAt(at(), [company, row({})], memory(), true)?.spaceId, "spc_own");
});

test("nothing is said in a browser, in Personal itself, or when no Personal is on this computer", () => {
  assert.equal(chatsAt(at(), [row({})], memory(), false), null);
  assert.equal(chatsAt(at("personal"), [row({})], memory(), true), null);
  assert.equal(chatsAt(at(), [company], memory(), true), null);
  assert.equal(chatsAt(at(), [row({ address: "https://own.example" })], memory(), true), null, "a Personal on another computer does not hold these chats");
});

test("it is said once for each company and each person", () => {
  const store = memory();
  keepTold(at(), store);
  assert.equal(chatsAt(at(), [row({})], store, true), null);
  assert.ok(chatsAt(at("team", "spc_2"), [row({})], store, true));
  assert.ok(chatsAt(at("team", "spc_1", "usr_olivia"), [row({})], store, true));
});

test("storage that can not be read or written breaks nothing, and nothing is said that could not be remembered", () => {
  const shut = { getItem: () => { throw new Error("shut"); }, setItem: () => { throw new Error("full"); } } as unknown as KeyValueStore;
  assert.equal(chatsAt(at(), [row({})], shut, true), null);
  assert.equal(chatsAt(at(), [row({})], undefined, true), null);
  assert.doesNotThrow(() => keepTold(at(), shut));
});

test("the Mac app is known by its bridge", () => {
  assert.equal(inDesktopApp({ __TAURI__: { core: { invoke: () => null } } }), true);
  assert.equal(inDesktopApp({}), false);
});
