import test from "node:test";
import assert from "node:assert/strict";
import { check } from "./environment.ts";
import type { Get } from "./environment.ts";

const main = [{ name: "main", type: "branch" }];
const asks = (...logins: string[]) => [
  { type: "required_reviewers", reviewers: logins.map((login) => ({ type: "User", reviewer: { login } })) },
];
const github =
  (env: object, branches: object[] = main): Get =>
  async (path) =>
    path.endsWith("policies") ? { branch_policies: branches } : env;
const limited = { deployment_branch_policy: { custom_branch_policies: true } };

test("a place limited to main may hold the beta key; the store one also asks the owner, and no administrator can skip that", async () => {
  await check("ios-beta", github({ ...limited, protection_rules: [] }));
  const store = { ...limited, protection_rules: asks("irfad7"), can_admins_bypass: false };
  await check("ios-store", github(store));
  for (const protection_rules of [[], asks(), asks("someone-else"), asks("irfad7", "someone-else")])
    await assert.rejects(check("ios-store", github({ ...store, protection_rules })), /irfad7, and nobody else/);
  for (const can_admins_bypass of [true, undefined])
    await assert.rejects(check("ios-store", github({ ...store, can_admins_bypass })), /skip the yes/);
});

test("a place GitHub made by itself, or one open to other branches or tags, is refused", async () => {
  await assert.rejects(
    check("ios-beta", github({ deployment_branch_policy: null, protection_rules: [] })),
    /main only/,
  );
  for (const branches of [
    [],
    [...main, { name: "v*", type: "tag" }],
    [{ name: "main", type: "tag" }],
    [{ name: "*", type: "branch" }],
  ])
    await assert.rejects(check("ios-beta", github(limited, branches)), /main only/);
});
