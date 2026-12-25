// A picture pasted into the chat, or a file dropped on it, is added to the message box.
import assert from "node:assert/strict";
import test from "node:test";
import { filesIn, NO_FOLDERS } from "./drop-files.ts";

const file = (name: string) => ({ name }) as File;
function setup(takes = true) {
  const root = new EventTarget() as unknown as HTMLElement;
  const got: string[] = [];
  const off = filesIn(root, (files) => (got.push(...files.map((f) => f.name)), takes));
  const fire = (type: string, extra: object): boolean => {
    const e = Object.assign(new Event(type, { cancelable: true }), extra);
    root.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return { got, fire, off };
}
const clip = (files: File[], text = "") => ({ clipboardData: { files, getData: () => text } });
const drag = (files: File[], types = ["Files"]) => ({ dataTransfer: { files, types } });

test("a pasted picture or copied file is added", () => {
  const { got, fire } = setup();
  assert.equal(fire("paste", clip([file("shot.png")])), true);
  assert.equal(fire("paste", clip([file("plan.pdf")], "plan.pdf")), true);
  assert.deepEqual(got, ["shot.png", "plan.pdf"]);
});

test("pasting words stays pasting words, even when a picture of them comes along", () => {
  const { got, fire } = setup();
  assert.equal(fire("paste", clip([], "hello")), false);
  assert.equal(fire("paste", clip([file("image.png")], "a paragraph from a document")), false);
  assert.deepEqual(got, []);
});

test("a dropped file is added and never opens in place of the app", () => {
  const { got, fire } = setup();
  assert.equal(fire("dragover", drag([])), true);
  assert.equal(fire("drop", drag([file("a.csv")])), true);
  assert.deepEqual(got, ["a.csv"]);
});

test("dragging something that is not a file is left alone", () => {
  const { got, fire } = setup();
  assert.equal(fire("dragover", drag([], ["text/plain"])), false);
  assert.equal(fire("drop", drag([], ["text/plain"])), false);
  assert.deepEqual(got, []);
});

test("off takes it away", () => {
  const { got, fire, off } = setup();
  off();
  fire("paste", clip([file("shot.png")]));
  assert.deepEqual(got, []);
});

/** A clock the test turns by hand. */
function clock() {
  let now = 0;
  const due = new Set<{ at: number; fn: () => void }>();
  return {
    after: (ms: number, fn: () => void) => {
      const one = { at: now + ms, fn };
      due.add(one);
      return () => void due.delete(one);
    },
    tick(ms: number) {
      now += ms;
      for (const one of due) if (one.at <= now && due.delete(one)) one.fn();
    },
  };
}

/** Just enough of a page: a root that can hold the layer, and a node inside it. */
function page(takes: { words: string; ok: boolean } | null = { words: "Drop to add to this chat", ok: true }) {
  const inside = {};
  const time = clock();
  const shown: { className: string; textContent: string; parentNode: unknown; remove(): void; setAttribute(): void }[] = [];
  const root = Object.assign(new EventTarget(), {
    contains: (n: unknown) => n === inside,
    ownerDocument: {
      createElement: () => ({ className: "", textContent: "", parentNode: null as unknown, setAttribute() {}, remove() { shown.splice(shown.indexOf(this), 1); this.parentNode = null; } }),
    },
    appendChild(el: (typeof shown)[number]) { el.parentNode = root; shown.push(el); },
  }) as unknown as HTMLElement;
  const got: string[] = [];
  const said: string[] = [];
  const off = filesIn(root, (files) => (got.push(...files.map((f) => f.name)), true), { over: () => takes, say: (s) => said.push(s) }, time.after);
  const fire = (type: string, extra: object): Event => {
    const e = Object.assign(new Event(type, { cancelable: true }), extra);
    root.dispatchEvent(e);
    return e;
  };
  return { time, root, fire, off, got, said, inside, words: () => shown.map((s) => s.textContent) };
}

test("a file held over the chat says where it goes, and a drop or leaving the window takes that away", () => {
  const p = page();
  p.fire("dragover", drag([]));
  p.fire("dragover", drag([]));
  assert.deepEqual(p.words(), ["Drop to add to this chat"], "one layer, however often the drag reports");
  p.fire("drop", drag([file("a.csv")]));
  assert.deepEqual(p.words(), []);
  p.fire("dragover", drag([]));
  p.fire("dragleave", { relatedTarget: null });
  p.time.tick(100);
  assert.deepEqual(p.words(), []);
});

test("moving over messages never flickers, and a drag that simply stops is put away", () => {
  const p = page();
  p.fire("dragover", drag([]));
  p.fire("dragleave", { relatedTarget: p.inside });
  p.time.tick(100);
  assert.equal(p.words().length, 1, "from one message to the next");
  // some browsers do not say where the pointer went: the next report keeps the layer
  p.fire("dragleave", { relatedTarget: null });
  p.time.tick(50);
  p.fire("dragover", drag([]));
  p.time.tick(100);
  assert.equal(p.words().length, 1);
  p.time.tick(700);
  assert.deepEqual(p.words(), [], "Escape ends the drag without a word to the page");
});

test("only the chat that took the drag says so", () => {
  const p = page();
  const e = Object.assign(new Event("dragover", { cancelable: true }), drag([]));
  e.preventDefault();
  p.root.dispatchEvent(e);
  assert.deepEqual(p.words(), []);
  p.off();
});

test("a chat that takes no files says so while the file is still held", () => {
  const p = page({ words: "Guests can\u0027t send files.", ok: false });
  assert.equal(p.fire("dragover", drag([])).defaultPrevented, true, "and the drop still does not open the file in place of the app");
  assert.deepEqual(p.words(), ["Guests can\u0027t send files."]);
  p.off();
  assert.deepEqual(p.words(), []);
});

test("a folder is never silently lost: the files beside it are added and the folder is named as not added", () => {
  const p = page();
  const item = (dir: boolean) => ({ kind: "file", webkitGetAsEntry: () => ({ isDirectory: dir }) });
  p.fire("drop", { dataTransfer: { types: ["Files"], files: [file("Photos"), file("a.csv")], items: [item(true), item(false)] } });
  assert.deepEqual(p.got, ["a.csv"]);
  assert.deepEqual(p.said, [NO_FOLDERS]);
});
