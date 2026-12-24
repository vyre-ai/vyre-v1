// identity.whoami carries the person's email only once they have proved it is theirs: they joined by signing in at an identity provider as the address they were invited at. An address an invitation was merely sent to is kept but
// not shown as who they are, and emailVerified says which it is.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness, KEYS, DEVICE } from "./wire.ts";
import { SEED_PERSON } from "../fixtures/seed.ts";
import { provisionAccount } from "../projections.ts";

const P = SEED_PERSON;
const invite = (email?: string) => ({ inviteId: "inv_1", role: "rol_member", groups: [], invitedBy: "usr_owner", ...(email ? { email } : {}) });
const input = { code: "CODE-1", username: "newbie", password: "a long enough password", keys: KEYS, ...DEVICE };
const whoami = async (h: ReturnType<typeof harness>, personId: string) => handlers["identity.whoami"](h.as(personId), {});
const joinPlain = (h: ReturnType<typeof harness>, email?: string) =>
  handlers["invites.accept_create_account"]({ ...h.anon, invites: { peek: () => invite(email), accept: () => undefined } } as never, input);
/** Joining when everyone must use single sign-on: the provider proves the address the person signed in as. */
function joinProved(h: ReturnType<typeof harness>, invited: string, provedAs: string) {
  const held = new Map<string, { email: string; bind(p: string): void }>();
  const ctx = {
    ...h.anon,
    invites: { peek: () => invite(invited), accept: () => undefined },
    signInPolicy: {
      current: () => ({ allowPassword: false, allowGithub: false, requireSso: true, secondFactor: "off" }),
      methods: { github: false, sso: ["google"], newMemberMfaEnrollment: false },
    },
    sso: {
      providers: () => [{ key: "google", title: "Google" }],
      resolve: () => null,
      offer: (k: string) => k,
      prove: (_k: string, id: string) => held.get(id) ?? null,
    },
  } as never;
  return (async () => {
    const { start } = (await handlers["identity.sso_join_start"](ctx, { code: "CODE-1", provider: "google" })) as { start: string };
    held.set(decodeURIComponent(start.split("link=")[1]!), { email: provedAs, bind: () => undefined });
    return handlers["invites.accept_create_account"](ctx, { ...input, ssoProvider: "google" });
  })();
}

test("an address an invitation was sent to, but nobody proved, is not shown: no email, emailVerified false", async () => {
  const h = harness();
  await joinPlain(h, "New.Person@Firm.test");
  const who = await whoami(h, h.registered.at(-1)!.person);
  assert.equal("email" in who, false);
  assert.equal(who.emailVerified, false);
});

test("a person who signed in at the provider as the invited address is signed in as it, kept in lower case, verified", async () => {
  const h = harness();
  await joinProved(h, "New.Person@Firm.test", "NEW.person@firm.test");
  const who = await whoami(h, h.registered.at(-1)!.person);
  assert.equal(who.email, "new.person@firm.test");
  assert.equal(who.emailVerified, true);
});

test("a person who joined with no address, or whose account was made another way, has no email and is not verified; whoami is otherwise as it was", async () => {
  const h = harness();
  await joinPlain(h);
  const who = await whoami(h, h.registered.at(-1)!.person);
  assert.deepEqual([who.name, "email" in who, who.emailVerified], ["newbie", false, false]);
  await provisionAccount(h.anon, P);
  const seeded = await whoami(h, P.personId);
  assert.deepEqual(["email" in seeded, seeded.emailVerified], [false, false]);
});
