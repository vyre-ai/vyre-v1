import test from "node:test";
import assert from "node:assert/strict";
import { followComputerZone, keepOwnZone, zoneLine } from "./zone.ts";

const server = (source: string, refuse = false) => {
  const sets: Record<string, unknown>[] = [];
  const call = async (cap: string, input: Record<string, unknown>): Promise<unknown> => {
    if (cap === "settings.get") return { row: { source } };
    if (refuse) throw new Error("no");
    sets.push(input);
    return {};
  };
  return { sets, call };
};

test("setup keeps this computer's time zone for the owner", async () => {
  const s = server("default");
  assert.equal(await keepOwnZone(s.call, "America/Los_Angeles"), true);
  assert.deepEqual(s.sets, [{ key: "profile.timezone", value: "America/Los_Angeles" }]);
});

test("a time zone the person chose is left alone", async () => {
  const s = server("person");
  assert.equal(await keepOwnZone(s.call, "America/Los_Angeles"), false);
  assert.deepEqual(s.sets, []);
});

test("a refusal does not undo the setup", async () => {
  assert.equal(await keepOwnZone(server("default", true).call, "America/Los_Angeles"), false);
});

const NOW = Date.UTC(2026, 11, 28, 12);
const box = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};
/** A server that remembers the person's zone, as settings.get and settings.set do. */
const person = (value: string, source = "person") => {
  const state = { value, source, refuse: false };
  const call = async (cap: string, input: Record<string, unknown>): Promise<unknown> => {
    if (cap === "settings.get") return { row: { value: state.value, source: state.source } };
    if (state.refuse) throw new Error("no");
    state.value = input["value"] as string;
    state.source = "person";
    return {};
  };
  return { state, call };
};
const open = (s: ReturnType<typeof person>, store: ReturnType<typeof box>, zone: string) => followComputerZone(s.call, store, "spc_1:per_1", zone, NOW);

test("a zone saved long ago is moved to this computer's, and the person is told which it was", async () => {
  const s = person("Asia/Karachi");
  assert.deepEqual(await open(s, box(), "Asia/Bangkok"), { from: "Asia/Karachi" });
  assert.equal(s.state.value, "Asia/Bangkok");
});

test("a zone picked by hand afterwards stays, until the computer itself moves", async () => {
  const s = person("Asia/Karachi"), store = box();
  await open(s, store, "Asia/Bangkok");
  s.state.value = "Europe/London"; // Undo, or chosen in Settings
  assert.equal(await open(s, store, "Asia/Bangkok"), null);
  assert.equal(s.state.value, "Europe/London");
  assert.deepEqual(await open(s, store, "America/New_York"), { from: "Europe/London" });
});

test("a person with no zone gets this computer's and is told nothing", async () => {
  const s = person("UTC", "default");
  assert.equal(await open(s, box(), "Asia/Bangkok"), null);
  assert.equal(s.state.value, "Asia/Bangkok");
});

test("two names for the same clock change the saved one without a word", async () => {
  const s = person("Asia/Bangkok");
  assert.equal(await open(s, box(), "Asia/Ho_Chi_Minh"), null);
  assert.equal(s.state.value, "Asia/Ho_Chi_Minh");
});

test("a computer that only says UTC moves nobody", async () => {
  const s = person("Asia/Bangkok");
  assert.equal(await open(s, box(), "UTC"), null);
  assert.equal(s.state.value, "Asia/Bangkok");
});

test("a save that failed is tried again at the next opening", async () => {
  const s = person("Asia/Karachi"), store = box();
  s.state.refuse = true;
  assert.equal(await open(s, store, "Asia/Bangkok"), null);
  s.state.refuse = false;
  assert.deepEqual(await open(s, store, "Asia/Bangkok"), { from: "Asia/Karachi" });
});

test("where the browser keeps nothing, only a missing zone is filled in", async () => {
  const s = person("Asia/Karachi");
  assert.equal(await followComputerZone(s.call, undefined, "spc_1:per_1", "Asia/Bangkok", NOW), null);
  assert.equal(s.state.value, "Asia/Karachi");
});

test("the line says where they are now, and Undo puts the old zone back", async () => {
  const s = person("Asia/Bangkok");
  let shown: { words: string; undo(): void } | null = null;
  zoneLine(s.call, "Asia/Karachi", "Asia/Bangkok", (l) => void (shown = l));
  const line = shown as unknown as { words: string; undo(): void };
  assert.equal(line.words, "Your time zone is now Bangkok, as on this computer.");
  line.undo();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.state.value, "Asia/Karachi");
  assert.equal(shown, null);
});

test("an Undo that did not save says so and can be pressed again", async () => {
  const s = person("Asia/Bangkok");
  s.state.refuse = true;
  const lines: ({ words: string; undo(): void } | null)[] = [];
  zoneLine(s.call, "Asia/Karachi", "Asia/Bangkok", (l) => void lines.push(l));
  lines[0]!.undo();
  await new Promise((r) => setImmediate(r));
  assert.equal(lines[1]?.words, "That did not save. Your time zone is still Bangkok.");
});
