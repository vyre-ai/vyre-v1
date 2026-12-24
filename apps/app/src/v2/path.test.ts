// The /v2 address.
import test from "node:test";
import assert from "node:assert/strict";
import { isV2Path, markV2Entry, onV2Entry, parseV2Path, placePath, plainPart } from "./path.ts";

test("only /v2 and what is under it is a v2 address", () => {
  assert.equal(isV2Path("/v2"), true);
  assert.equal(isV2Path("/v2/chat"), true);
  assert.equal(isV2Path("/v2x"), false);
  assert.equal(isV2Path("/chat"), false);
  assert.equal(isV2Path("/"), false);
});

test("the address names the surface and its options", () => {
  assert.deepEqual(parseV2Path("/v2"), {
    name: null,
    place: null,
    view: null,
    id: null,
    theme: null,
    start: null,
    sample: false,
  });
  assert.deepEqual(parseV2Path("/v2/mail", "?view=list&id=9&theme=dark&start=a,b&data=sample"), {
    name: "mail",
    place: null,
    view: "list",
    id: "9",
    theme: "dark",
    start: ["a", "b"],
    sample: true,
  });
  assert.equal(parseV2Path("/v2/mail", "?theme=purple").theme, null);
});

test("shell places are paths under /v2, not surface names", () => {
  assert.equal(parseV2Path("/v2/p/launch/t/th1").place, "p/launch/t/th1");
  assert.equal(parseV2Path("/v2/p/launch/t/th1").name, null);
  assert.equal(parseV2Path("/v2/c/ag_mira").place, "c/ag_mira");
  assert.equal(parseV2Path("/v2/w/settings/team/").place, "w/settings/team");
  assert.equal(parseV2Path("/v2/p/a%20b").place, "p/a%20b", "segments stay as the shell encoded them");
  assert.equal(parseV2Path("/v2").place, null);
  assert.equal(parseV2Path("/v2/pages").name, "pages", "a name that starts with p is still a name");
  assert.equal(placePath(""), "/v2");
  assert.equal(placePath("p/launch"), "/v2/p/launch");
});

test("a tab that came in by a /v2 link is still a /v2 one after the address is rewritten", () => {
  assert.equal(onV2Entry(), false);
  markV2Entry();
  assert.equal(onV2Entry(), true);
});

test("the old automations board\x27s address opens the Automations screen; one automation still opens its own page", () => {
  assert.equal(parseV2Path("/v2/run").name, "autos");
  assert.equal(parseV2Path("/v2/run", "?view=project&id=calls&data=sample").name, "run");
  assert.equal(parseV2Path("/v2/run", "?view=loop&id=auto_1").name, "run");
  assert.equal(parseV2Path("/v2/run", "?view=loop&id=auto_1").view, "loop");
});

test("a broken address is no name of anything, and never an error", () => {
  assert.equal(parseV2Path("/v2/%E0%A4%A").name, "%E0%A4%A");
  assert.equal(parseV2Path("/v2/c/%E0%A4%A").place, "c/%E0%A4%A");
  assert.equal(plainPart("%E0%A4%A"), "%E0%A4%A");
  assert.equal(plainPart("th%20r"), "th r");
});
