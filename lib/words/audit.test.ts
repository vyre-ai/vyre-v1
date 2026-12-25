// An audit row or an event in a person's words: who did what to which thing, no dotted names, ids or module words. Every act the registry has is run through the guard.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { actParts, auditPhrase, auditSentence, leaksCode, sayWords } from "./audit.ts";

const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as {
  capabilities: { name: string; audit?: string }[];
  events: { name: string }[];
};

test("known acts read as sentences", () => {
  assert.equal(
    auditSentence({ actor: "Priya Raman", action: "files.save", resource: "Fee agreement.pdf" }),
    "Priya Raman saved the file Fee agreement.pdf",
  );
  assert.equal(auditSentence({ actor: "Priya Raman", action: "files.save" }), "Priya Raman saved a file");
  assert.equal(
    auditSentence({ actor: "Dex", action: "tasks.working_notes.set", onBehalfOf: "Andrea" }),
    "Dex changed the working notes of a task, for Andrea",
  );
  assert.equal(
    auditSentence({ actor: "Omar", action: "tasks.working_notes.set", resource: "Send Noel the link" }),
    "Omar changed the working notes of Send Noel the link",
  );
  assert.equal(auditSentence({ actor: "Sara", action: "records.create" }), "Sara created a record");
  assert.equal(auditSentence({ actor: "Sara", action: "files.delete" }), "Sara deleted a file");
  assert.equal(auditSentence({ actor: "Mira", action: "vault.share" }), "Mira shared the Vault");
  assert.equal(
    auditSentence({ actor: "", action: "access.actors.create" }),
    "Someone added an outside tool",
  );
});

test("a thing done to someone joins with its own word, and a named thing says what kind it is", () => {
  assert.equal(
    auditSentence({ actor: "Priya Raman", action: "access.roles.assign", resource: "Omar Haddad" }),
    "Priya Raman assigned a role to Omar Haddad",
  );
  assert.equal(
    auditSentence({ actor: "Priya Raman", action: "access.groups.remove_member", resource: "Sales" }),
    "Priya Raman removed a group member from Sales",
  );
  assert.equal(
    auditSentence({
      actor: "Intake",
      action: "records.reveal",
      resource: "Rivera engagement",
      onBehalfOf: "Priya Raman",
    }),
    "Intake revealed the record Rivera engagement, for Priya Raman",
  );
  assert.equal(
    auditSentence({ actor: "Tom Reyes", action: "agents.delete", resource: "Dex" }),
    "Tom Reyes deleted the agent Dex",
  );
});

test("events read the same way, and a state needs no actor", () => {
  assert.equal(auditPhrase("file.comment_resolved"), "resolved the comment of a file");
  assert.equal(auditPhrase("file.renamed", "plan.md"), "renamed the file plan.md");
  assert.match(
    auditSentence({ actor: "x", action: "call.recording_ready" }),
    /^Call recording is ready$|^Recording of a call is ready$/i,
  );
});

test("code words are said plainly", () => {
  assert.equal(sayWords("working_notes"), "working notes");
  assert.equal(sayWords("mcp"), "connected tool");
  assert.equal(sayWords("pull_request"), "pull request");
  assert.deepEqual(actParts("access.actors.create").verb, "created");
});

test("every act the registry has reads without a dotted name, an id, an underscore word or a module word", () => {
  const acts = [...new Set([...registry.capabilities.map((c) => c.name), ...registry.events.map((e) => e.name)])];
  assert.ok(acts.length > 1500, `${acts.length} acts`);
  const bad: string[] = [];
  for (const a of acts) {
    for (const line of [
      auditSentence({ actor: "Priya Raman", action: a }),
      auditSentence({ actor: "Priya Raman", action: a, resource: "Fee agreement.pdf", onBehalfOf: "Andrea" }),
    ]) {
      const why = leaksCode(line);
      if (why) bad.push(`${a}: ${line} (${why})`);
      if (!/^[A-Z]/.test(line) || line.length < 8) bad.push(`${a}: "${line}" is not a sentence`);
    }
  }
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} acts leak code`);
});

test("the guard catches what it is for", () => {
  assert.equal(leaksCode("Priya files save the item"), null);
  assert.ok(leaksCode("Priya ran tasks.update"));
  assert.ok(leaksCode("Opened rec_01a1b2c3d4e5f6"));
  assert.ok(leaksCode("Priya did working_notes"));
  assert.ok(leaksCode("The epoch bumped"));
  assert.equal(leaksCode("Priya saved Fee agreement.pdf"), null, "a file name is not a dotted name");
});

test("joining reads as sentences a person says (owner walk, 12 Nov: 'Vyre accepted the create account of an invite', 'created an invite of a member')", () => {
  assert.equal(
    auditSentence({ actor: "Olivia Owner", action: "members.invites.create", resource: "Northwind Studio" }),
    "Olivia Owner made an invite to the Space",
  );
  assert.equal(
    auditSentence({ actor: "Maya Lin", action: "members.accept" }),
    "Maya Lin joined the Space from an invite",
  );
  assert.equal(
    auditSentence({ actor: "Vyre", action: "invites.accept_create_account" }),
    "Vyre set up a new member's account",
  );
  assert.equal(auditSentence({ actor: "Vyre", action: "access.groups.add_member" }), "Vyre added a member to a team");
  assert.equal(
    auditSentence({ actor: "Vyre", action: "access.roles.assign" }),
    "Vyre assigned a role",
    "a role given while someone joins reads plainly; with a name it keeps 'assigned a role to Omar'",
  );
  assert.equal(
    auditSentence({ actor: "Olivia Owner", action: "access.share" }),
    "Olivia Owner shared an item",
    "not 'shared the access settings'",
  );
  for (const a of [
    "members.invites.create",
    "members.accept",
    "invites.accept_create_account",
    "access.groups.add_member",
    "access.roles.assign",
  ])
    assert.equal(leaksCode(auditSentence({ actor: "Vyre", action: a })), null, a);
});

test("every identity act reads as a sentence: none is built from its parts into sign-in settings", () => {
  const acts = [
    "sign_in",
    "sign_out",
    "sign_in_options",
    "carry_sign_in",
    "carry_use",
    "change_password",
    "claim_issue",
    "ensure_space",
    "github_link",
    "github_sign_in",
    "github_unlink",
    "set_github",
    "keys_get",
    "keys_put",
    "link_account",
    "pair_create",
    "pair_redeem",
    "passkey_register",
    "passkey_remove",
    "recovery_fetch",
    "recovery_restore",
    "recovery_save",
    "reset_start",
    "reset_preview",
    "reset_complete",
    "sso_join_start",
    "sso_link",
    "sso_sign_in",
    "totp_begin",
    "totp_confirm",
    "totp_remove",
    "verify_second_factor",
    "space_name",
  ];
  for (const a of acts) {
    const line = auditSentence({ actor: "Mia", action: `identity.${a}` });
    assert.ok(!/sign-in settings|sign in sign-in|sign is out/.test(line), `${a}: ${line}`);
  }
  assert.equal(auditSentence({ actor: "Mia", action: "identity.sign_out" }), "Mia signed out");
});

test("the approval gate and the AI providers read as what happened, never as machine words", () => {
  assert.equal(auditSentence({ actor: "You", action: "gate.release" }), "You carried out an action after it was approved");
  assert.equal(auditSentence({ actor: "You", action: "gate.park" }), "You held an action until someone approves it");
  assert.equal(auditSentence({ actor: "Vyre", action: "providers.mark_signin_needed" }), "Vyre found that an AI account needs signing in again");
  assert.equal(auditSentence({ actor: "You", action: "providers.space_key.use" }), "You let an agent use the Space AI key");
  assert.equal(auditSentence({ actor: "Walker Lee", action: "access.labels.set" }), "Walker Lee changed how sensitive a folder or channel is");
  assert.equal(auditSentence({ actor: "Walker Lee", action: "vault.item.put" }), "Walker Lee saved something in the Vault");
  for (const c of [...registry.capabilities, ...registry.events].filter((x) => /^(gate|providers|access)\./.test(x.name))) {
    const said = auditPhrase(c.name);
    assert.ok(!/ in (approval rules|AI providers|access settings)\b|\bthe (park|mark)\b|\bthe (access settings|with)\b/.test(said), `${c.name}: "${said}"`);
  }
});
