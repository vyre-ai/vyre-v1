// The one offer above the Automations list: how it reads, and what has to be true before a setup session starts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../provider/types.ts";
import { suggestionHtml } from "./list.ts";
import { maps } from "./live.ts";

const opening = maps.act!["autos.suggestion.opening"]!;
const ask = { itemId: "it1", agentId: "ag1" };
const server = (status: unknown) => {
  const calls: string[] = [];
  const call = (cap: string): Promise<unknown> => {
    calls.push(cap);
    return Promise.resolve(cap === "access.connector_builder.status" ? status : {});
  };
  return { calls, call };
};

test("the question is in bold, what else it means follows, and hostile words stay words", () => {
  const h = suggestionHtml({ itemId: "i", appName: "<b>", text: "Set up <b> for Automations? Your agent will be allowed to build connectors." }, undefined);
  assert.match(h, /<b>Set up &lt;b&gt; for Automations\?<\/b> <span>Your agent will be allowed/);
  assert.equal(suggestionHtml(null, undefined), "");
});

test("an agent that cannot open the item is not given the role, and the person is told why", async () => {
  const s = server({ reaches: false, canGrant: true });
  await assert.rejects(async () => opening.input!(ask, s.call as never, {} as never), (e) => e instanceof DataError && /cannot open that Vault item/.test(e.sentence));
  assert.ok(!s.calls.includes("access.connector_builder.grant"));
});

test("a person who may not give the role is told who can, and nothing is granted", async () => {
  const s = server({ reaches: true, allowed: false, canGrant: false });
  await assert.rejects(async () => opening.input!(ask, s.call as never, {} as never), (e) => e instanceof DataError && /admin/.test(e.sentence));
  assert.ok(!s.calls.includes("access.connector_builder.grant"));
});

test("the press gives the role when the person may, and the first words carry a handle and no value", async () => {
  const s = server({ reaches: true, allowed: false, canGrant: true });
  assert.deepEqual(await opening.input!(ask, s.call as never, {} as never), { itemId: "it1" });
  assert.deepEqual(s.calls, ["access.connector_builder.status", "access.connector_builder.grant"]);
  const out = opening.out!({ item: { handle: "@stripe", name: "Stripe API key", value: "sk_live_not_for_anyone" } }, {}, undefined, s.call as never, {} as never) as { text: string };
  assert.match(out.text, /Add Stripe to Automations\. Vault handle @stripe\./);
  assert.doesNotMatch(out.text, /sk_live/);
});
