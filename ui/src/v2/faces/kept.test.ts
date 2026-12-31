// An agent\x27s colour is known from the first paint: the device keeps each face it has been told, and before that there is no colour rather than a guess.
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>([["vyre.faces", JSON.stringify({ agt_before: "h2" })]]);
const disk = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const { faceKnown, keepFacesIn, knowFaces, recipe } = await import("./shapes.ts");
const { chatColour } = await import("../room/composer.ts");
const own = (lead: string) => chatColour({ head: { solo: true }, composer: { lead } } as never);
keepFacesIn(disk);

test("a face kept from last time draws the right colour before the list of agents is read", () => {
  assert.equal(faceKnown("agt_before"), true);
  assert.equal(recipe("agt_before").colour, "lime");
  assert.match(own("agt_before"), /^#/);
});

test("an agent not heard of yet has no colour, then its own, kept for next time", () => {
  assert.equal(own("agt_new"), "");
  knowFaces([{ agentId: "agt_new", face: "h2" }, { agentId: "agt_plain" }]);
  assert.match(own("agt_new"), /^#/);
  assert.equal(faceKnown("agt_plain"), true);
  knowFaces([{ agentId: "agt_new", name: "New" }]);
  assert.equal(recipe("agt_new").colour, "lime", "a row without a face does not forget the face");
  assert.equal(JSON.parse(store.get("vyre.faces")!).agt_new, "h2");
});

test("after sign-out nothing is left for the next person, and nothing is written", () => {
  keepFacesIn(null);
  assert.equal(faceKnown("agt_new"), false);
  knowFaces([{ agentId: "agt_late", face: "h2" }]);
  assert.equal(JSON.parse(store.get("vyre.faces")!).agt_late, undefined);
});
