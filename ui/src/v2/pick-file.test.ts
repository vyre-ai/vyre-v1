// ctx.pickFile: only on a person's gesture, one at a time, the files or null, and the input never stays on the page.
import test from "node:test";
import assert from "node:assert/strict";
import { ALREADY_CHOOSING, NEEDS_GESTURE, createPickFile } from "./pick-file.ts";
import type { PickEnv, PickInput } from "./pick-file.ts";

function fakeEnv(gesture: boolean) {
  const log: string[] = [];
  const inputs: (PickInput & { fire(t: "change" | "cancel"): void })[] = [];
  const env: PickEnv = {
    gesture: () => gesture,
    create() {
      const ls: Record<string, () => void> = {};
      const el = {
        type: "",
        accept: "",
        multiple: false,
        hidden: false,
        files: null as ArrayLike<File> | null,
        click: () => void log.push("click"),
        remove: () => void log.push("remove"),
        addEventListener: (t: string, f: () => void) => void (ls[t] = f),
        fire: (t: "change" | "cancel") => ls[t]?.(),
      };
      inputs.push(el);
      return el;
    },
    attach: () => void log.push("attach"),
  };
  return { env, log, inputs, set: (g: boolean) => void (gesture = g) };
}
const file = (n: string): File => ({ name: n }) as unknown as File;

test("without a person's gesture it rejects and opens nothing", async () => {
  const f = fakeEnv(false);
  await assert.rejects(() => createPickFile(f.env)({ accept: ".lic" }), { message: NEEDS_GESTURE });
  assert.deepEqual(f.log, []);
  assert.equal(f.inputs.length, 0);
});

test("on a gesture it opens a hidden file input with the accept list and multiple, and resolves the chosen files", async () => {
  const f = fakeEnv(true);
  const p = createPickFile(f.env)({ accept: ".lic,.txt", multiple: true });
  const i = f.inputs[0]!;
  assert.deepEqual([i.type, i.accept, i.multiple, i.hidden], ["file", ".lic,.txt", true, true]);
  assert.deepEqual(f.log, ["attach", "click"]);
  i.files = [file("a.lic"), file("b.lic")];
  i.fire("change");
  assert.deepEqual(
    (await p)!.map((x) => x.name),
    ["a.lic", "b.lic"],
  );
  assert.deepEqual(f.log, ["attach", "click", "remove"]);
});

test("cancel resolves null, an empty choice resolves null, and the input is removed each time", async () => {
  const f = fakeEnv(true);
  const pick = createPickFile(f.env);
  const a = pick();
  f.inputs[0]!.fire("cancel");
  assert.equal(await a, null);
  const b = pick();
  f.inputs[1]!.files = [];
  f.inputs[1]!.fire("change");
  assert.equal(await b, null);
  assert.equal(f.log.filter((x) => x === "remove").length, 2);
});

test("a second pick while one is open is refused; after it closes another may open", async () => {
  const f = fakeEnv(true);
  const pick = createPickFile(f.env);
  const first = pick();
  await assert.rejects(() => pick(), { message: ALREADY_CHOOSING });
  f.inputs[0]!.fire("cancel");
  await first;
  const again = pick();
  f.inputs[1]!.fire("cancel");
  assert.equal(await again, null);
});

test("the gesture is checked at every call: a pick that was allowed does not allow the next", async () => {
  const f = fakeEnv(true);
  const pick = createPickFile(f.env);
  const a = pick();
  f.inputs[0]!.fire("cancel");
  await a;
  f.set(false);
  await assert.rejects(() => pick(), { message: NEEDS_GESTURE });
});

test("a picture asks for the camera with accept and capture; any other file has neither capture nor a narrow list", async () => {
  const f = fakeEnv(true);
  const pick = createPickFile(f.env);
  const a = pick({ accept: "image/*", capture: "environment" });
  const i = f.inputs[0]!;
  assert.deepEqual([i.accept, i.capture, i.multiple], ["image/*", "environment", false]);
  i.files = [file("garden.jpg")];
  i.fire("change");
  assert.deepEqual((await a)!.map((x) => x.name), ["garden.jpg"]);
  const b = pick({ multiple: true });
  const j = f.inputs[1]!;
  assert.equal(j.accept, "");
  assert.equal(j.capture, undefined);
  j.fire("cancel");
  await b;
});
