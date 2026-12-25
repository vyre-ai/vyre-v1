// Light, dark or like the computer from the menu: the same setting Settings > Appearance writes, painted at once, kept on this device, and right in the first frame at the next start.
import test from "node:test";
import assert from "node:assert/strict";
import { chooseLook, followLook } from "./look-mode.ts";
import { rememberLook } from "./settings-look.ts";
import { DEFAULT_LOOK, LOOK_KEY } from "../../places/settings/look.ts";
import { bootScript } from "../../startup/boot.ts";

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
let dark = false;
const onDevice: ((e: { matches: boolean }) => void)[] = [];
const onStorage: ((e: { key: string }) => void)[] = [];
const attrs = new Map<string, string>();
const root = {
  setAttribute: (k: string, v: string) => void attrs.set(k, v),
  getAttribute: (k: string) => attrs.get(k) ?? null,
  removeAttribute: (k: string) => void attrs.delete(k),
  style: { setProperty() {}, removeProperty() {} },
};
const g = globalThis as Record<string, unknown>;
g["localStorage"] = storage;
g["document"] = { documentElement: root, getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } };
g["matchMedia"] = () => ({ get matches() { return dark; }, addEventListener: (_t: string, f: (e: { matches: boolean }) => void) => void onDevice.push(f), removeEventListener: (_t: string, f: (e: { matches: boolean }) => void) => void onDevice.splice(onDevice.indexOf(f), 1) });
g["addEventListener"] = (t: string, f: (e: { key: string }) => void) => void (t === "storage" && onStorage.push(f));
g["removeEventListener"] = (_t: string, f: (e: { key: string }) => void) => void (onStorage.includes(f) && onStorage.splice(onStorage.indexOf(f), 1));

const theme = (): string | undefined => attrs.get("data-theme");
function runtime(server: unknown = undefined) {
  const saved: unknown[] = [];
  return {
    saved,
    rt: {
      me: { id: "usr_a" },
      space: { id: "spc_1" },
      call: async (cap: string, input: unknown): Promise<unknown> => {
        if (cap === "settings.get") return { row: { value: server } };
        saved.push(input);
        return {};
      },
    } as never,
  };
}
const reset = (): void => { mem.clear(); attrs.clear(); dark = false; onDevice.length = 0; onStorage.length = 0; };
/** What the next start paints before the app has run. */
function firstFrame(): string | undefined {
  attrs.clear();
  const win = { performance: { mark() {}, now: () => 0 }, location: { search: "" }, URLSearchParams, document: { documentElement: root, querySelector: () => null }, navigator: {}, addEventListener() {}, setTimeout() {}, localStorage: storage, matchMedia: g["matchMedia"] };
  new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), win);
  return theme();
}

test("dark paints at once, is the Appearance setting, and is there in the first frame next time", async () => {
  reset();
  const { rt, saved } = runtime();
  const done = chooseLook(rt, "dark");
  assert.equal(theme(), "dark", "before the Space has answered");
  assert.equal(attrs.get("data-look"), "dark", "the menu can mark it");
  await done;
  assert.deepEqual(saved, [{ key: LOOK_KEY, value: { ...DEFAULT_LOOK, mode: "dark" } }]);
  assert.equal(firstFrame(), "dark");
});

test("like the computer: the first frame and the open app both follow the computer", async () => {
  reset();
  const { rt } = runtime();
  await chooseLook(rt, "device");
  assert.equal(theme(), "light");
  dark = true;
  assert.equal(firstFrame(), "dark", "opened again on a dark computer: no day colours first");
  dark = false;
  followLook(rt);
  dark = true;
  for (const f of onDevice) f({ matches: true });
  assert.equal(theme(), "dark", "the computer changed while the app was open");
});

test("skins picked on another device are kept: only light or dark changes", async () => {
  reset();
  const { rt, saved } = runtime({ ...DEFAULT_LOOK, day: "linen", night: "graphite" });
  await chooseLook(rt, "light");
  assert.equal((saved[0] as { value: { day: string; mode: string } }).value.day, "linen");
  assert.equal((saved[0] as { value: { mode: string } }).value.mode, "light");
});

test("an older fixed light or dark from the same device does not win over the new choice", async () => {
  reset();
  mem.set("vyre.appearance.v1", JSON.stringify({ personId: "usr_a", spaceId: "spc_1", spaces: { spc_1: { skin: "system", mode: "light" } }, spaceSkin: {} }));
  await chooseLook(runtime().rt, "dark");
  assert.equal(theme(), "dark");
  assert.equal(firstFrame(), "dark");
});

test("a second open window takes the choice", () => {
  reset();
  followLook(runtime().rt);
  rememberLook("usr_a", { ...DEFAULT_LOOK, mode: "dark" });
  for (const f of onStorage) f({ key: "vyre.look.usr_a" });
  assert.equal(theme(), "dark");
});

test("the Space cannot be reached: this device still keeps the choice", async () => {
  reset();
  const rt = { me: { id: "usr_a" }, space: { id: "spc_1" }, call: async () => { throw new Error("offline"); } } as never;
  await chooseLook(rt, "dark");
  assert.equal(theme(), "dark");
  assert.equal(firstFrame(), "dark");
});
