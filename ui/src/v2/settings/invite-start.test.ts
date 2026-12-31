// An invite says how long it lasts and where the person starts, and can be made again.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const OLD = { id: "inv_1", role: "rol_member", email: "new@example.com", groups: ["grp_a"], agents: [], projects: [], channels: ["chn_b"], expiresAt: Date.UTC(2026, 11, 20), createdAt: Date.UTC(2026, 11, 19), createdBy: "usr_1", state: "open" };
const DATA = {
  "settings.whoami": { principal: { id: "usr_1" }, permissions: ["members.invite"] },
  "settings.people": { principals: [] },
  "settings.roles": { roles: [{ id: "rol_member", name: "Member" }] },
  "settings.invites": { invites: [OLD] },
  "settings.teams": { groups: [{ id: "grp_everyone", name: "Everyone", members: [] }, { id: "grp_a", name: "Legal", members: [] }] },
  "invite.channels": { channels: [{ channelId: "chn_home", name: "vyre" }, { channelId: "chn_b", name: "filings" }] },
  "invite.home": { channel: { channelId: "chn_home" } },
};

async function team() {
  const el = fakeEl();
  const k = fakeCtx(DATA, { view: "settings", start: ["still", "page=members"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush(); await flush();
  return { el, k };
}
const made = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((a) => a.a === "settings.invite").map((a) => a.input as Record<string, unknown>);

test("the invite carries the days and the places picked", async () => {
  const { el, k } = await team();
  press(el, "email or link");
  press(el, "7 days");
  press(el, "30 days");
  press(el, "Choose where else they start");
  await flush(); await flush();
  assert.ok(!words(el).includes("Everyone ✓") && !words(el).includes("#vyre"), words(el));
  press(el, "Legal");
  press(el, "#filings");
  press(el, "Make the invite");
  await flush();
  const x = made(k)[0]!;
  assert.deepEqual([x["expiresInDays"], x["groups"], x["channels"], x["projects"]], [30, ["grp_a"], ["chn_b"], undefined]);
});

test("New link takes the old one back, then makes the same invite again", async () => {
  const { el, k } = await team();
  press(el, "New link");
  await flush(); await flush();
  assert.deepEqual(k.acts.map((a) => a.a).filter((a) => a.startsWith("settings.invite")), ["settings.invite-revoke", "settings.invite"]);
  const x = made(k)[0]!;
  assert.deepEqual([x["email"], x["groups"], x["channels"], x["expiresInDays"]], ["new@example.com", ["grp_a"], ["chn_b"], 1]);
});
