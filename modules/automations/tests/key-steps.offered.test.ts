// An AI step may name the AI account the picker offers the person who saves, also when they hold no level on it in the Vault (a member and the company's key). Everything else keeps the Vault rule.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import { alice, create, node } from "../fixtures/seed.ts";

const OFFERED = "#Company_AI";
const NOT_KEPT = "#Chats_Only";
const SOMEONE_ELSES = "#Bobs_Key";

/** A member: the Vault gives them no level on any key; the engine offers one company key, and lists one that is not kept for automations. */
function member(
  accounts: () => unknown = () => ({
    accounts: [
      {
        ref: OFFERED,
        title: "Company AI",
        name: SOMEONE_ELSES,
        mine: false,
        status: "ok",
        usable: true,
        aliases: ["#Company_AI_Old"],
      },
      {
        ref: NOT_KEPT,
        title: "Chats only",
        mine: false,
        status: "ok",
        usable: false,
        why: "An admin has not kept this account for this kind of work.",
      },
    ],
  }),
) {
  const asked: unknown[] = [];
  const h = harness({
    calls: {
      "vault.items.list": () => ({ items: [] }),
      "engine.accounts.list": (i: unknown) => {
        asked.push(i);
        return accounts();
      },
    },
  });
  const save = (n: ReturnType<typeof node>): Promise<{ automation: { id: string } }> =>
    h.call("automations.create", create({ definition: { triggers: [{ key: "manual" }], nodes: [n] } }), alice);
  return { h, asked, save };
}
const ai = (input: Record<string, unknown> = {}, picked?: Record<string, unknown>) =>
  node("a", "ai", { prompt: "Sum up", ...input }, picked ? { ai: picked } : {});
const refused = (p: Promise<unknown>, why: string): Promise<void> =>
  assert.rejects(
    p,
    (e) => {
      assert.equal(codeOf(e), "permission.no_grant", why);
      assert.equal(reasonOf(e), "key_not_yours", why);
      return true;
    },
    why,
  );

test("a member saves the company AI key they are offered, as the account of the step, as its backup, and under its old handle", async () => {
  const { save, asked } = member();
  await save(ai({}, { keyId: OFFERED }));
  await save(ai({ keyId: OFFERED }));
  await save(ai({}, { keyId: OFFERED, backupKeyId: "#Company_AI_Old" }));
  assert.deepEqual(asked[0], { place: "automation" }, "the same question the picker asks");
});

test("a key kept for other work, another person's key, and one only named like it are refused", async () => {
  const { save } = member();
  await refused(save(ai({}, { keyId: NOT_KEPT })), "not kept for automations");
  await refused(
    save(ai({}, { keyId: SOMEONE_ELSES })),
    "another person's key, although an offered one carries its name",
  );
  await refused(save(ai({}, { keyId: OFFERED, backupKeyId: NOT_KEPT })), "the backup is checked too");
  await refused(save(ai({ keyId: SOMEONE_ELSES }, { keyId: OFFERED })), "both places a step names its account");
});

test("being offered as the AI account does not let the key be used for anything else", async () => {
  const { save } = member();
  await refused(save(ai({ prompt: `Say ${OFFERED}` }, { keyId: OFFERED })), "in the prompt");
  const request = { method: "GET", url: "https://api.acme.example/v1", auth: { kind: "bearer", handle: OFFERED } };
  await refused(save(node("a", "http_request", request)), "sent with a web request");
  await refused(
    save(node("a", "http_request", { ...request, auth: { kind: "none" }, keyId: OFFERED })),
    "a step that is no AI step",
  );
});

test("when the engine does not answer, nothing counts as offered", async () => {
  const { save } = member(() => {
    throw new Error("down");
  });
  await refused(save(ai({}, { keyId: OFFERED })), "no answer");
});
