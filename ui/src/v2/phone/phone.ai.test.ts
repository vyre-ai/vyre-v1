// The phone's Home says when no AI account is connected, and the line opens where one is connected.
import assert from "node:assert/strict";
import test from "node:test";
import { viewHome } from "./home.ts";
import { maps } from "./live.ts";

const home = { space: "Northwind", needs: 0, messages: 0, cards: [], placeholder: "Ask anyone" } as never;
const read = async (items: { key: string; title: string; done?: boolean }[]) =>
  maps.get!["phone.license"]!.out!({ visible: true, items: items.map((i) => ({ done: false, ...i })) }, {}) as never;
const ai = { key: "connect_ai_account", title: "Connect an AI account" };

test("no AI account is said on Home and opens AI accounts", async () => {
  const html = viewHome({ ...(home as object), license: await read([ai]) } as never, "", "O");
  assert.match(
    html,
    /<button[^>]*data-a="me-go" data-to="ai"[^>]*>Connect an AI account\. Nothing else works without one\.</,
  );
});

test("the license comes first, and a connected account says nothing", async () => {
  const both = viewHome(
    {
      ...(home as object),
      license: await read([ai, { key: "enter_license", title: "Enter your license code" }]),
    } as never,
    "",
    "O",
  );
  assert.match(both, />Enter your license code in Settings/);
  assert.doesNotMatch(both, /Connect an AI account/);
  assert.equal(await read([{ ...ai, done: true }]), null);
});

test("a license reminder with days to run does not hide that no AI account is connected", async () => {
  const html = viewHome(
    {
      ...(home as object),
      license: await read([{ key: "license_grace", title: "Enter your license code by 22 January 2027" }, ai]),
    } as never,
    "",
    "O",
  );
  assert.match(html, /data-to="ai"/);
});
