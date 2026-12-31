// Where the button check starts and what it follows on the 2.0 screens (scripts/click/v2-places.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { isV2Path, parseV2Path } from "../../apps/app/src/v2/path.ts";
import { PLACES } from "../../apps/app/src/v2/front.ts";
import { isOld, unproven, v2PlaceOf, v2Seeds } from "./v2-places.mjs";

const ORIGIN = "http://127.0.0.1:9";

test("the walk starts on 2.0 addresses only, one for every place the app has", () => {
  const seeds = v2Seeds(ORIGIN, { chat: "thr_abcd", project: "prj_abcd" }).map((u) => new URL(u).pathname);
  for (const p of seeds) assert.ok(isV2Path(p), p);
  const places = seeds.map((p) => parseV2Path(p).place ?? "");
  for (const place of Object.values(PLACES)) assert.ok(places.includes(place), `the walk never opens "${place}"`);
  assert.ok(places.includes("c/thr_abcd") && places.includes("p/prj_abcd"));
});

test("a thing the seed could not make adds no address", () => {
  assert.equal(v2Seeds(ORIGIN, {}).length, v2Seeds(ORIGIN).length);
  assert.ok(!v2Seeds(ORIGIN).some((u) => u.includes("undefined")));
});

test("screens are counted by place, and an old page is not followed", () => {
  assert.equal(v2PlaceOf(`${ORIGIN}/v2`), "home");
  assert.equal(v2PlaceOf(`${ORIGIN}/v2/w/files`), "files");
  assert.equal(v2PlaceOf(`${ORIGIN}/v2/w/file/fil_abcd`), "file");
  assert.equal(v2PlaceOf(`${ORIGIN}/v2/c/thr_abcd`), "chat");
  assert.equal(v2PlaceOf(`${ORIGIN}/v2/p/prj_abcd/t/thr_abcd`), "project");
  assert.equal(v2PlaceOf(`${ORIGIN}/console/overview`), null);
  assert.equal(v2PlaceOf(`${ORIGIN}/v2x`), null);
});

test("a walk that did not finish, pressed nothing or met a screen that failed to load proves nothing", () => {
  assert.deepEqual(unproven({ clicks: 800, unvisited: 0, loadErrors: [] }), []);
  assert.match(unproven({ clicks: 800, unvisited: 108, loadErrors: [] }).join(), /108 states were not opened/);
  assert.match(unproven({ clicks: 0, unvisited: 0, loadErrors: [] }).join(), /nothing was pressed/);
  assert.match(unproven({ clicks: 800, unvisited: 0, loadErrors: [{ screen: "/v2/w/mail" }] }).join(), /did not load.*\/v2\/w\/mail/);
});

test("a press that lands on an old page is caught, another server's page is not ours to judge", () => {
  assert.equal(isOld(`${ORIGIN}/settings#screen=settings.page`, ORIGIN), true);
  assert.equal(isOld(`${ORIGIN}/v2/w/settings`, ORIGIN), false);
  assert.equal(isOld("https://example.com/settings", ORIGIN), false);
});
