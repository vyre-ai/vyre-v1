// What Docker says about its address pools (workspace.ts poolsOf): read from /info DefaultAddressPools. The first body is what the box's real Docker 29.10.2 answered (no pool configured: null); the second has the shape
// Docker documents for `default-address-pools` in daemon.json.
import test from "node:test";
import assert from "node:assert/strict";
import { poolsOf } from "../workspace.ts";

const REAL = '{"ID":"X","Containers":0,"ServerVersion":"29.10.2","DefaultAddressPools":null,"Driver":"overlayfs"}';
const CONFIGURED =
  '{"ServerVersion":"29.10.2","DefaultAddressPools":[{"Base":"10.200.0.0/16","Size":24},{"Base":"fd12:3456::/48","Size":64}]}';

test("the answer of a Docker with no configured pool is an answer: an empty list, not a failed read", () => {
  assert.deepEqual(poolsOf(REAL), []);
});

test("a configured pool is its base block, and nothing else of the answer is read", () => {
  assert.deepEqual(poolsOf(CONFIGURED), ["10.200.0.0/16", "fd12:3456::/48"]);
});

test("an answer that is not that shape names none", () => {
  for (const body of [
    "",
    "not json",
    "[]",
    '{"DefaultAddressPools":"x"}',
    '{"DefaultAddressPools":[{"Size":24}]}',
    '{"DefaultAddressPools":[{"Base":5}]}',
  ])
    assert.equal(poolsOf(body), null, body);
});
