// A picture pasted into the chat, or a file dropped on it, is added to the message box.
import assert from "node:assert/strict";
import test from "node:test";
import { filesIn } from "./drop-files.ts";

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
